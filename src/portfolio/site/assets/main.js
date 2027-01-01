// 순수 JS. 서버 기능에 기대지 않으며, 아래 두 기능 모두 실패해도 페이지는 그대로 보인다.
document.documentElement.classList.add("js");

// 1) 스크롤 진입 시 살짝 나타나기
(() => {
  const items = document.querySelectorAll(".reveal");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || !("IntersectionObserver" in window)) {
    items.forEach((el) => el.classList.add("is-visible"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        io.unobserve(entry.target);
      });
    },
    { rootMargin: "0px 0px -10% 0px", threshold: 0.1 },
  );
  items.forEach((el) => io.observe(el));
})();

// 지금 읽는 구역의 메뉴에 표시를 남긴다. sections: 구역 요소 → 메뉴 링크(들)
function markCurrent(sections, root = null, onChange = () => {}) {
  if (!("IntersectionObserver" in window)) return;
  const visible = new Set();
  const order = [...sections.keys()];
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)));
      const current = order.filter((s) => visible.has(s)).pop();
      order.forEach((s) => {
        [sections.get(s)].flat().forEach((link) => {
          if (s === current) link.setAttribute("aria-current", "location");
          else link.removeAttribute("aria-current");
        });
      });
      onChange(current);
    },
    { root, rootMargin: "0px 0px -65% 0px" },
  );
  order.forEach((s) => io.observe(s));
}
markCurrent(
  new Map(
    [...document.querySelectorAll("main > section[id]")].map((s) => [
      s,
      [...document.querySelectorAll(`.nav-links a[href="#${s.id}"], .tabbar a[href="#${s.id}"]`)],
    ]),
  ),
);

// 2) 프로젝트 상세 팝업. 카드(링크·버튼 제외)나 "자세히 보기"를 누르면 열린다.
//    주소에 #project-... 가 붙어 있으면 해당 팝업을 바로 연다(링크 공유용).
(() => {
  const dialogs = new Map(
    [...document.querySelectorAll("dialog.project-dialog")].map((d) => [d.id, d]),
  );
  if (!dialogs.size || typeof HTMLDialogElement !== "function") return;

  let opener = null;
  const wide = window.matchMedia("(min-width: 1024px)");

  // 목차: 넓은 화면에서는 본문 옆에 계속 보이고, 좁은 화면에서는 위에 붙은 막대를 눌러 펼친다
  const buildToc = (dialog, body, headings) => {
    const content = document.createElement("div");
    content.className = "dialog-content";
    content.append(...body.childNodes);

    const toc = document.createElement("nav");
    toc.className = "project-toc";
    toc.setAttribute("aria-label", "프로젝트 목차");
    toc.innerHTML = '<details><summary><span>목차</span><strong>개요</strong></summary><ol></ol></details>';
    const details = toc.querySelector("details");
    const now = toc.querySelector("summary strong");
    const list = toc.querySelector("ol");
    body.append(toc, content);

    const syncWidth = () => { details.open = wide.matches; };
    syncWidth();
    wide.addEventListener("change", syncWidth);

    const jump = (target) => {
      const bar = wide.matches ? 0 : toc.offsetHeight;
      body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - bar - 24;
      target.focus({ preventScroll: true });
    };
    const buttons = new Map();
    headings.forEach((heading) => {
      heading.tabIndex = -1;
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = heading.textContent.trim();
      button.addEventListener("click", () => {
        if (!wide.matches) details.open = false;
        jump(heading);
      });
      item.append(button);
      list.append(item);
      buttons.set(heading.parentElement, button);
    });
    markCurrent(buttons, body, (section) => {
      now.textContent = section ? buttons.get(section).textContent : "개요";
    });

    // 펼친 목차는 바깥을 누르거나 Esc를 누르면 목차만 닫힌다
    const isOpenOver = () => !wide.matches && details.open;
    content.addEventListener("click", () => { if (isOpenOver()) details.open = false; });
    dialog.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !isOpenOver()) return;
      e.preventDefault();
      details.open = false;
      details.querySelector("summary").focus({ preventScroll: true });
    });
    dialog.addEventListener("close", syncWidth);
  };

  const open = (id, from) => {
    const dialog = dialogs.get(id);
    if (!dialog || dialog.open) return;
    opener = from || null;
    dialog.showModal();
    dialog.querySelector(".dialog-body").scrollTop = 0;
    document.documentElement.classList.add("dialog-open");
    if (location.hash !== `#${id}`) history.replaceState(null, "", `#${id}`);
  };

  dialogs.forEach((dialog) => {
    const body = dialog.querySelector(".dialog-body");
    const headings = [...body.querySelectorAll(":scope > section > h3")];
    if (headings.length) buildToc(dialog, body, headings);

    dialog.addEventListener("close", () => {
      document.documentElement.classList.remove("dialog-open");
      if (location.hash === `#${dialog.id}`) {
        history.replaceState(null, "", location.pathname + location.search);
      }
      if (opener) opener.focus({ preventScroll: true });
    });
    // 바깥(배경)을 누르면 닫기
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
    dialog.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => dialog.close());
    });
  });

  document.querySelectorAll("[data-open]").forEach((btn) => {
    btn.addEventListener("click", () => open(btn.dataset.open, btn));
  });

  document.querySelectorAll("[data-project]").forEach((card) => {
    card.classList.add("is-clickable");
    card.addEventListener("click", (e) => {
      if (e.target.closest("a, button")) return;
      if (window.getSelection && String(window.getSelection()).length) return;
      open(card.dataset.project, card.querySelector("[data-open]"));
    });
  });

  const fromHash = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (dialogs.has(id)) open(id);
  };
  window.addEventListener("hashchange", fromHash);
  fromHash();
})();

// 3) 저작권 연도
document.querySelectorAll("[data-year]").forEach((el) => {
  el.textContent = String(new Date().getFullYear());
});


// 연락처는 프로젝트 상세와 별도로 열어 현재 위치와 주소를 유지한다.
(() => {
  const dialog = document.getElementById("contact-dialog");
  if (!dialog?.showModal) return;
  const status = dialog.querySelector("[role=status]");
  document.querySelectorAll("[data-contact]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      status.textContent = "";
      dialog.showModal();
      document.documentElement.classList.add("dialog-open");
    });
  });
  dialog.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => document.documentElement.classList.remove("dialog-open"));
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.querySelector("[data-copy-email]").addEventListener("click", async () => {
    const email = dialog.querySelector("strong");
    try {
      await navigator.clipboard.writeText(email.textContent.trim());
      status.textContent = "이메일 주소를 복사했어요.";
    } catch {
      window.getSelection()?.selectAllChildren(email);
      status.textContent = "선택된 이메일 주소를 직접 복사해 주세요.";
    }
  });
})();

// 그림 크게 보기: 작은 화면에서는 글자가 읽히는 크기로 열고 밀어서 본다.
(() => {
  if (typeof HTMLDialogElement !== "function") return;
  const viewer = document.createElement("dialog");
  viewer.className = "image-viewer";
  viewer.setAttribute("aria-label", "그림 크게 보기");
  viewer.innerHTML =
    '<button class="dialog-close" type="button" aria-label="닫기"><i class="ph ph-x" aria-hidden="true"></i></button><div class="image-scroll" tabindex="0"><img alt=""></div>';
  document.body.append(viewer);
  const large = viewer.querySelector("img");
  viewer.querySelector("button").addEventListener("click", () => viewer.close());
  viewer.addEventListener("click", (e) => {
    if (e.target !== large) viewer.close();
  });
  // Esc는 그림만 닫고 뒤의 상세 창은 남긴다
  viewer.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    viewer.close();
  });
  document.querySelectorAll(".dialog-body figure").forEach((figure) => {
    const img = figure.querySelector("img");
    if (!img) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "zoom";
    button.setAttribute("aria-label", `그림 크게 보기: ${img.alt}`);
    button.innerHTML = '<i class="ph ph-arrows-out-simple" aria-hidden="true"></i> 크게 보기';
    const show = () => {
      large.src = img.currentSrc || img.src;
      large.alt = img.alt;
      viewer.showModal();
    };
    button.addEventListener("click", show);
    img.addEventListener("click", show);
    figure.append(button);
  });
})();
