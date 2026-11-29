"""Auth 라우터 — Google / Kakao / Apple OAuth + JWT 발급."""
import functools
import json
import logging
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Request, Form
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import create_access_token
from app.db.database import get_db
from app.routers.dependencies import get_current_user
from app.services import oauth_service as oauth
from app.services.user_service import get_or_create_oauth_user
from app.models.user import User

logger = logging.getLogger("auth")
router = APIRouter(prefix="/auth", tags=["auth"])


# state 는 보안상 외부 저장소(redis 등) 권장 — 개인 로컬용은 세션 미들웨어 또는 메모리
# 여기서는 cookie 에 임시로 저장 (HttpOnly, SameSite=Lax)
STATE_COOKIE = "oauth_state"


# 앱(iOS·Android)에서 시작한 로그인은 결과를 웹이 아니라 앱 주소로 돌려준다.
# 앱은 기기 브라우저(iOS 인증 창·Android Custom Tabs)로 로그인을 열고, 이 주소로 돌아온 토큰을 받는다.
# Google 은 앱 안 웹뷰에서의 로그인을 막기 때문에 이 경로가 필요하다.
APP_COOKIE = "oauth_app"
APP_CALLBACK = "com.threesecondtrip.app://auth"


def _callback_base(request: Request | None) -> str:
    if request is not None and request.cookies.get(APP_COOKIE) == "1":
        return APP_CALLBACK
    return f"{settings.frontend_origin}{settings.frontend_callback_path}"


def _clear_oauth_cookies(resp: RedirectResponse) -> RedirectResponse:
    resp.delete_cookie(STATE_COOKIE, path="/")
    resp.delete_cookie(APP_COOKIE, path="/")
    return resp


def _redirect_with_token(token: str, request: Request | None = None) -> RedirectResponse:
    """OAuth 성공 후 프론트(웹 또는 앱)로 토큰 전달.
    URL hash fragment(`#token=...`) 사용 — referrer / 서버 로그에 토큰 미노출.
    state cookie 도 함께 삭제 (one-time use).
    """
    return _clear_oauth_cookies(RedirectResponse(f"{_callback_base(request)}#token={token}", status_code=302))


def _redirect_with_error(reason: str, request: Request | None = None) -> RedirectResponse:
    """OAuth 취소·실패 시 JSON 오류 화면 대신 앱으로 돌려보낸다.
    reason: cancelled | state | failed — 프론트가 안내 문구를 고른다."""
    return _clear_oauth_cookies(RedirectResponse(f"{_callback_base(request)}#login_error={reason}", status_code=302))


def _friendly_callback(fn):
    """콜백에서 생긴 오류를 앱으로 되돌리는 리다이렉트로 바꾼다."""
    @functools.wraps(fn)
    async def wrapper(*args, **kwargs):
        request = kwargs.get("request")
        if kwargs.get("error") or not kwargs.get("code"):
            return _redirect_with_error("cancelled", request)
        try:
            return await fn(*args, **kwargs)
        except HTTPException as e:
            detail = str(e.detail or "")
            return _redirect_with_error("state" if "state" in detail.lower() else "failed", request)
        except Exception:
            logger.exception("[oauth] callback failed")
            return _redirect_with_error("failed", request)
    return wrapper


def _set_state_cookie(response: RedirectResponse, state: str, app: bool = False) -> RedirectResponse:
    response.set_cookie(STATE_COOKIE, state, httponly=True, samesite="lax", max_age=600, path="/")
    if app:
        response.set_cookie(APP_COOKIE, "1", httponly=True, samesite="lax", max_age=600, path="/")
    else:
        response.delete_cookie(APP_COOKIE, path="/")
    return response


def _check_state(request: Request, state: str | None) -> None:
    """OAuth state 강제 검증.
    - state 미존재 → 400
    - cookie 미존재 또는 불일치 → 400
    - 통과 시 호출자가 cookie 를 삭제 (응답 객체에서) — 본 함수는 검증만.
    """
    if not state:
        raise HTTPException(status_code=400, detail="Missing OAuth state")
    cookie_state = request.cookies.get(STATE_COOKIE)
    if not cookie_state or cookie_state != state:
        raise HTTPException(status_code=400, detail="Invalid OAuth state")


# ============ GOOGLE ============
@router.get("/google/login")
async def google_login(app: bool = False):
    if not settings.google_client_id:
        raise HTTPException(status_code=501, detail="Google OAuth not configured")
    state = oauth.make_state()
    url = oauth.google_authorize_url(state)
    resp = RedirectResponse(url, status_code=302)
    return _set_state_cookie(resp, state, app)


@router.get("/google/callback")
@_friendly_callback
async def google_callback(request: Request, code: str | None = None, state: str | None = None,
                         error: str | None = None, db: Session = Depends(get_db)):
    _check_state(request, state)
    try:
        token_resp = await oauth.google_exchange_code(code)
        access_token = token_resp.get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="Google token exchange failed")
        profile = await oauth.google_fetch_userinfo(access_token)
    except HTTPException:
        raise
    except Exception:
        logger.exception("[google] callback failed")
        raise HTTPException(status_code=500, detail="Google login failed")
    mapped = oauth.google_map_user(profile)
    if not mapped["provider_user_id"]:
        raise HTTPException(status_code=500, detail="Invalid Google profile")
    user = get_or_create_oauth_user(db, **mapped)
    jwt_token = create_access_token(user_id=user.id, token_version=user.token_version or 0)
    return _redirect_with_token(jwt_token, request)


# ============ KAKAO ============
@router.get("/kakao/login")
async def kakao_login(app: bool = False):
    if not settings.kakao_client_id:
        raise HTTPException(status_code=501, detail="Kakao OAuth not configured")
    state = oauth.make_state()
    url = oauth.kakao_authorize_url(state)
    resp = RedirectResponse(url, status_code=302)
    return _set_state_cookie(resp, state, app)


@router.get("/kakao/callback")
@_friendly_callback
async def kakao_callback(request: Request, code: str | None = None, state: str | None = None,
                         error: str | None = None, db: Session = Depends(get_db)):
    _check_state(request, state)
    try:
        token_resp = await oauth.kakao_exchange_code(code)
        access_token = token_resp.get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="Kakao token exchange failed")
        profile = await oauth.kakao_fetch_userinfo(access_token)
    except HTTPException:
        raise
    except Exception:
        logger.exception("[kakao] callback failed")
        raise HTTPException(status_code=500, detail="Kakao login failed")
    mapped = oauth.kakao_map_user(profile)
    if not mapped["provider_user_id"]:
        raise HTTPException(status_code=500, detail="Invalid Kakao profile")
    user = get_or_create_oauth_user(db, **mapped)
    jwt_token = create_access_token(user_id=user.id, token_version=user.token_version or 0)
    return _redirect_with_token(jwt_token, request)


# ============ APPLE ============
@router.get("/apple/login")
async def apple_login(app: bool = False):
    if not settings.apple_client_id:
        raise HTTPException(status_code=501, detail="Apple OAuth not configured")
    state = oauth.make_state()
    url = oauth.apple_authorize_url(state)
    resp = RedirectResponse(url, status_code=302)
    return _set_state_cookie(resp, state, app)


@router.post("/apple/callback")
@_friendly_callback
async def apple_callback_post(
    request: Request,
    code: str | None = Form(None),
    state: str | None = Form(None),
    user: str | None = Form(None),     # Apple 첫 로그인 시 form_post 로 보냄
    id_token: str | None = Form(None),
    error: str | None = Form(None),
    db: Session = Depends(get_db),
):
    _check_state(request, state)
    try:
        token_resp = await oauth.apple_exchange_code(code)
        id_tok = token_resp.get("id_token") or id_token
        if not id_tok:
            raise HTTPException(status_code=400, detail="Apple id_token missing")
        claims = await oauth.apple_validate_id_token(id_tok)
    except HTTPException:
        raise
    except Exception:
        logger.exception("[apple] callback failed")
        raise HTTPException(status_code=500, detail="Apple login failed")
    user_payload = None
    if user:
        try: user_payload = json.loads(user)
        except Exception: user_payload = None
    mapped = oauth.apple_map_user(claims, user_payload)
    if not mapped["provider_user_id"]:
        raise HTTPException(status_code=500, detail="Invalid Apple claims")
    db_user = get_or_create_oauth_user(db, **mapped)
    jwt_token = create_access_token(user_id=db_user.id, token_version=db_user.token_version or 0)
    return _redirect_with_token(jwt_token, request)


@router.get("/apple/callback")
async def apple_callback_get(request: Request, code: str | None = None, state: str | None = None,
                             error: str | None = None, db: Session = Depends(get_db)):
    """일부 환경에서 GET 콜백을 사용할 경우 — POST 와 동일 흐름. state 필수."""
    return await apple_callback_post(request, code=code, state=state, user=None, id_token=None, error=error, db=db)


# ============ USER INFO + LOGOUT ============
@router.get("/me")
async def me(current: User = Depends(get_current_user)):
    return {
        "id": current.id,
        "provider": current.provider,
        "email": current.email,
        "nickname": current.nickname,
        "profile_image_url": current.profile_image_url,
        "created_at": current.created_at.isoformat() if current.created_at else None,
    }


@router.post("/logout")
async def logout(current: User = Depends(get_current_user)):
    """JWT 는 stateless — 클라이언트가 토큰 폐기. 서버는 응답만."""
    return {"ok": True}


# ============ NAVER ============
@router.get("/naver/login")
async def naver_login(app: bool = False):
    if not settings.naver_client_id:
        raise HTTPException(status_code=501, detail="Naver OAuth not configured")
    state = oauth.make_state()
    url = oauth.naver_authorize_url(state)
    resp = RedirectResponse(url, status_code=302)
    return _set_state_cookie(resp, state, app)


@router.get("/naver/callback")
@_friendly_callback
async def naver_callback(request: Request, code: str | None = None, state: str | None = None,
                         error: str | None = None, db: Session = Depends(get_db)):
    _check_state(request, state)
    try:
        token_resp = await oauth.naver_exchange_code(code, state)
        access_token = token_resp.get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="Naver token exchange failed")
        profile = await oauth.naver_fetch_userinfo(access_token)
    except HTTPException:
        raise
    except Exception:
        logger.exception("[naver] callback failed")
        raise HTTPException(status_code=500, detail="Naver login failed")
    mapped = oauth.naver_map_user(profile)
    if not mapped["provider_user_id"]:
        raise HTTPException(status_code=500, detail="Invalid Naver profile")
    user = get_or_create_oauth_user(db, **mapped)
    jwt_token = create_access_token(user_id=user.id, token_version=user.token_version or 0)
    return _redirect_with_token(jwt_token, request)
