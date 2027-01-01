import base64
import hashlib
import os
import re

import pytest
from fastapi.testclient import TestClient

from portfolio import app as app_module
from portfolio.app import SITE, create_app
from portfolio.settings import Settings


def make_client(**overrides) -> TestClient:
    fields = {"version": "dev", "build_time": "", "pod_name": "", "chaos_enabled": False}
    return TestClient(create_app(Settings(**(fields | overrides))))


def test_index_is_portfolio_page_with_short_version():
    res = make_client(version="abc1234def5678", pod_name="p-1").get("/")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/html")
    assert "<h1" in res.text
    assert "배포 abc1234<" in res.text
    # 인터넷에 공개되는 화면이라 클러스터 안 이름은 보여 주지 않는다
    assert "p-1" not in res.text


def local_references() -> set[str]:
    """화면이 우리 서버에서 받는 파일들 (바깥 링크, 페이지 안 이동, 메일 제외)"""
    html = make_client(version="abc1234def5678").get("/").text
    refs = re.findall(r'(?:src|href|srcset)="([^"]+)"', html)
    return {r for r in refs if not r.startswith(("http", "#", "mailto:"))}


def test_page_files_are_all_under_assets_and_exist():
    # homelab의 Ingress는 / 와 /assets 만 연다. 다른 곳에 두면 밖에서 404가 된다
    refs = local_references()
    assert len(refs) > 10
    client = make_client()
    for ref in refs:
        assert ref.startswith("assets/"), ref
        assert client.get(f"/{ref}").status_code == 200, ref


def test_page_loads_nothing_from_other_sites():
    """아이콘·글꼴까지 직접 둔다. 남의 서버가 해킹되거나 멈춰도 화면에 영향이 없다 (누르는 링크 <a>는 예외)"""
    html = make_client().get("/").text
    tags = re.findall(r"<(?!a\s)[a-z]+\s[^>]*>", html)
    assert [t for t in tags if re.search(r'(?:src|href|srcset)="(?:https?:)?//', t)] == []
    for file in (SITE / "assets").rglob("*"):
        if file.suffix in {".css", ".js"}:
            code = re.sub(r"/\*.*?\*/", "", file.read_text(encoding="utf-8"), flags=re.S)
            assert not re.search(r"(?:https?:)?//[a-z0-9-]+\.[a-z]", code), file


def csp(client: TestClient) -> dict[str, list[str]]:
    """화면과 함께 보내는 허용 목록을 {종류: [허용한 곳]}으로"""
    header = client.get("/").headers["content-security-policy"]
    return {name: sources for name, *sources in (part.split() for part in header.split(";"))}


def test_browser_runs_only_our_scripts():
    """중간에서 끼운 스크립트(Cloudflare 통계 등)를 브라우저가 실행하지 않게 한다 (2026-12-31 공개 후 발견)"""
    policy = csp(make_client())
    for kind in ("script-src", "style-src"):
        others = [s for s in policy[kind] if s != "'self'" and not s.startswith("'sha256-")]
        assert others == [], kind
    # 적지 않은 종류(바깥으로 보내는 통신, 프레임 등)는 모두 막는다
    assert policy["default-src"] == ["'none'"]
    assert "connect-src" not in policy


@pytest.mark.parametrize("version", ["dev", "abc1234def5678"])
def test_inline_code_is_allowed_by_its_hash(version):
    """HTML 안에 직접 쓴 스크립트·스타일은 내용의 해시로 허용한다. 내용이 바뀌면 해시도 따라가야 화면이 깨지지 않는다"""
    client = make_client(version=version)
    html, policy = client.get("/").text, csp(client)
    for tag, kind in (("script", "script-src"), ("style", "style-src")):
        blocks = re.findall(rf"<{tag}>(.*?)</{tag}>", html, flags=re.S)
        want = {f"'sha256-{base64.b64encode(hashlib.sha256(b.encode()).digest()).decode()}'" for b in blocks}
        assert blocks and want == set(policy[kind]) - {"'self'"}, tag


def test_page_has_no_code_the_policy_would_block():
    html = make_client().get("/").text
    assert re.findall(r'<[^>]+\s(?:style|on[a-z]+)="', html) == []


def test_files_named_in_css_exist():
    client = make_client()
    checked = 0
    for css in (SITE / "assets").rglob("*.css"):
        for ref in re.findall(r"url\(([^)]+)\)", css.read_text(encoding="utf-8")):
            target = (css.parent / ref.strip("'\"")).relative_to(SITE).as_posix()
            assert client.get(f"/{target}").status_code == 200, target
            checked += 1
    assert checked > 100  # 글꼴 조각 92개 + 아이콘


def test_every_icon_has_a_drawing():
    css = (SITE / "assets/icons/icons.css").read_text(encoding="utf-8")
    code = (SITE / "index.html").read_text(encoding="utf-8")
    for icon in set(re.findall(r'class="ph (ph-[a-z-]+)', code)):
        assert f".{icon} " in css, icon


def test_css_and_js_urls_change_with_version():
    # Cloudflare와 브라우저가 옛 파일을 기억하므로, 배포마다 주소가 바뀌어야 새 화면이 바로 보인다
    refs = local_references()
    assert {"assets/styles.css?v=abc1234", "assets/main.js?v=abc1234"} <= refs


@pytest.mark.parametrize(
    "path", ["/assets", "/assets/", "/assets/images/", "/assets/nope.png", "/assets/%2e%2e/index.html", "/assets/..%2f..%2fapp.py"]
)
def test_assets_serves_only_files_inside(path):
    assert make_client().get(path).status_code == 404


def test_assets_share_one_metrics_label():
    client = make_client()
    client.get("/assets/styles.css")
    client.get("/assets/nope.png")
    body = client.get("/metrics").text
    assert 'path="/assets",status="200"' in body
    assert "styles.css" not in body
    assert "nope.png" not in body


def test_version_returns_build_info_as_json():
    # 클러스터 안에서만 보는 배포 정보 (밖에는 열지 않는다)
    client = make_client(version="abc123", build_time="2026-11-12T00:00:00Z", pod_name="p-1")
    res = client.get("/version")
    assert res.status_code == 200
    assert res.json() == {
        "version": "abc123",
        "build_time": "2026-11-12T00:00:00Z",
        "pod": "p-1",
    }


def test_healthz_and_readyz():
    client = make_client()
    assert client.get("/healthz").status_code == 200
    assert client.get("/readyz").status_code == 200


def test_metrics_exposes_request_counter():
    client = make_client()
    client.get("/")
    body = client.get("/metrics").text
    assert "http_requests_total" in body
    assert 'path="/"' in body


def test_chaos_hidden_when_disabled():
    client = make_client(chaos_enabled=False)
    assert client.post("/chaos/memory?mb=1").status_code == 404
    assert client.post("/chaos/crash").status_code == 404


def test_chaos_memory_allocates():
    res = make_client(chaos_enabled=True).post("/chaos/memory?mb=5")
    assert res.status_code == 202
    assert res.json()["held_mb"] >= 5


def rss_mb() -> float:
    """현재 프로세스가 실제로 차지한 물리 메모리 (Linux /proc)"""
    with open("/proc/self/statm") as f:
        pages = int(f.read().split()[1])
    return pages * os.sysconf("SC_PAGE_SIZE") / 2**20


def test_chaos_memory_is_resident():
    # 잡기만 하고 쓰지 않은 메모리는 Linux가 물리 메모리를 안 줘서 OOM 실험이 안 된다
    client = make_client(chaos_enabled=True)
    before = rss_mb()
    client.post("/chaos/memory?mb=64")
    assert rss_mb() - before >= 60


@pytest.mark.parametrize("mb", [0, 4097])
def test_chaos_memory_rejects_bad_size(mb):
    assert make_client(chaos_enabled=True).post(f"/chaos/memory?mb={mb}").status_code == 422


def test_chaos_crash_schedules_exit(monkeypatch):
    calls = []
    monkeypatch.setattr(app_module.os, "_exit", calls.append)
    res = make_client(chaos_enabled=True).post("/chaos/crash")
    assert res.status_code == 202
    assert calls == [1]


@pytest.mark.parametrize(("value", "expected"), [("1", False), ("yes", False), (None, False), ("true", True)])
def test_settings_chaos_only_true_string(monkeypatch, value, expected):
    if value is None:
        monkeypatch.delenv("CHAOS_ENABLED", raising=False)
    else:
        monkeypatch.setenv("CHAOS_ENABLED", value)
    assert Settings.from_env().chaos_enabled is expected
