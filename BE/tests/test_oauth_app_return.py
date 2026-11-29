"""앱에서 시작한 소셜 로그인은 결과를 앱 주소(com.threesecondtrip.app://auth)로 돌려준다."""
from app.core.config import settings
from app.routers.auth import APP_CALLBACK


def _enable_google(monkeypatch):
    monkeypatch.setattr(settings, "google_client_id", "test-client")
    monkeypatch.setattr(settings, "google_client_secret", "test-secret")


def test_app_login_sets_app_cookie(client, monkeypatch):
    _enable_google(monkeypatch)
    r = client.get("/auth/google/login", params={"app": "1"}, follow_redirects=False)
    assert r.status_code == 302
    assert r.cookies.get("oauth_app") == "1"


def test_web_login_has_no_app_cookie(client, monkeypatch):
    _enable_google(monkeypatch)
    client.cookies.clear()
    r = client.get("/auth/google/login", follow_redirects=False)
    assert r.status_code == 302
    assert "oauth_app" not in r.cookies


def test_cancelled_app_login_returns_to_app(client, monkeypatch):
    _enable_google(monkeypatch)
    client.cookies.clear()
    client.cookies.set("oauth_app", "1")
    r = client.get("/auth/google/callback", params={"error": "access_denied"}, follow_redirects=False)
    assert r.status_code == 302
    assert r.headers["location"] == f"{APP_CALLBACK}#login_error=cancelled"


def test_cancelled_web_login_returns_to_web(client, monkeypatch):
    _enable_google(monkeypatch)
    client.cookies.clear()
    r = client.get("/auth/google/callback", params={"error": "access_denied"}, follow_redirects=False)
    assert r.headers["location"].startswith(settings.frontend_origin)


def test_bad_state_app_login_returns_to_app(client, monkeypatch):
    _enable_google(monkeypatch)
    client.cookies.clear()
    client.cookies.set("oauth_app", "1")
    client.cookies.set("oauth_state", "right")
    r = client.get("/auth/google/callback", params={"code": "x", "state": "wrong"}, follow_redirects=False)
    assert r.headers["location"] == f"{APP_CALLBACK}#login_error=state"
