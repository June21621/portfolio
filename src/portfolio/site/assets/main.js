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

// 2) 프로젝트 상세 팝업. 카드(링크·버튼 제외)나 "자세히 보기"를 누르면 열린다.
//    주소에 #project-... 가 붙어 있으면 해당 팝업을 바로 연다(링크 공유용).
(() => {
  const dialogs = new Map(
    [...document.querySelectorAll("dialog.project-dialog")].map((d) => [d.id, d]),
  );
  if (!dialogs.size || typeof HTMLDialogElement !== "function") return;

  let opener = null;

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
    const overview = body.querySelector(".dialog-overview");
    const headings = body.querySelectorAll(":scope > section > h3");
    if (overview && headings.length) {
      const toc = document.createElement("nav");
      toc.className = "project-toc";
      toc.setAttribute("aria-label", "프로젝트 목차");
      toc.innerHTML = "<strong>목차</strong><ol></ol>";
      const list = toc.querySelector("ol");
      const jump = (target) => {
        const top = target.getBoundingClientRect().top - body.getBoundingClientRect().top;
        body.scrollTop += top - 18;
        target.focus({ preventScroll: true });
      };
      headings.forEach((heading, index) => {
        heading.tabIndex = -1;
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = heading.textContent.trim();
        button.addEventListener("click", () => jump(heading));
        item.append(button);
        list.append(item);
      });
      overview.after(toc);
      const shortcut = document.createElement("button");
      shortcut.type = "button";
      shortcut.className = "toc-shortcut";
      shortcut.textContent = "목차";
      shortcut.setAttribute("aria-label", "목차로 이동");
      shortcut.addEventListener("click", () => {
        jump(toc);
        list.querySelector("button").focus({ preventScroll: true });
      });
      dialog.querySelector(".dialog-close").before(shortcut);
    }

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
