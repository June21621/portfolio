import os
from html import escape
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, Query
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from portfolio import metrics
from portfolio.settings import Settings

# 디자인 파일. index.html은 / 로, 나머지(그림·CSS·JS)는 /assets 로 나간다
SITE = Path(__file__).parent / "site"
SHORT_SHA = 7


def render_index(version: str) -> str:
    """화면 아래에 배포 버전을 넣고, CSS·JS 주소를 배포마다 바꾼다(브라우저·Cloudflare가 기억한 옛 파일을 쓰지 않게)"""
    short = escape(version[:SHORT_SHA])
    page = (SITE / "index.html").read_text(encoding="utf-8")
    page = page.replace("?v=dev", f"?v={short}")
    return page.replace("data-deploy hidden></p>", f"data-deploy>배포 {short}</p>")


def create_app(settings: Settings) -> FastAPI:
    app = FastAPI(title="portfolio", docs_url=None, redoc_url=None, openapi_url=None)
    app.middleware("http")(metrics.record)
    app.add_api_route(metrics.METRICS_PATH, metrics.metrics_endpoint, methods=["GET"])

    page = render_index(settings.version)
    app.mount(metrics.ASSETS_PATH, StaticFiles(directory=SITE / "assets"))

    @app.get("/", response_class=HTMLResponse)
    def index() -> str:
        return page

    build_info = {
        "version": settings.version,
        "build_time": settings.build_time,
        "pod": settings.pod_name,
    }

    @app.get("/version")
    def version() -> dict:
        return build_info

    @app.get("/healthz")
    def healthz() -> dict:
        return {"status": "ok"}

    @app.get("/readyz")
    def readyz() -> dict:
        return {"status": "ok"}

    if settings.chaos_enabled:
        add_chaos_routes(app)
    return app


def add_chaos_routes(app: FastAPI) -> None:
    """lab에서만 켜는 실험용 엔드포인트. 꺼져 있으면 라우트 자체가 없어 404"""
    held: list[bytearray] = []

    @app.post("/chaos/memory", status_code=202)
    def chaos_memory(mb: int = Query(ge=1, le=4096)) -> dict:
        # 0으로 채워 실제 메모리를 차지하게 하고, 리스트에 쥐고 있어 해제되지 않는다
        held.append(bytearray(mb * 2**20))
        return {"held_mb": sum(len(b) for b in held) // 2**20}

    @app.post("/chaos/crash", status_code=202)
    def chaos_crash(tasks: BackgroundTasks) -> dict:
        # 응답을 보낸 뒤 비정상 종료 → 컨테이너 재시작
        tasks.add_task(os._exit, 1)
        return {"crashing": True}


app = create_app(Settings.from_env())
