import os
from pathlib import Path
import uuid
import hashlib
from datetime import datetime, timezone
import re
import httpx
from fastapi import UploadFile, File
from fastapi import FastAPI, Request, HTTPException, Query, UploadFile, File
from fastapi.responses import HTMLResponse, RedirectResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware
from pydantic import BaseModel, EmailStr, Field
from pwdlib import PasswordHash
from fastapi.staticfiles import StaticFiles

COUCHDB_URL = os.getenv("COUCHDB_URL", "http://127.0.0.1:5984")
COUCHDB_USER = os.getenv("COUCHDB_USER", "admin")
COUCHDB_PASSWORD = os.getenv("COUCHDB_PASSWORD", "admin")
DB_NAME = os.getenv("COUCHDB_DATABASE", "messenger")
SESSION_SECRET = os.getenv("SESSION_SECRET", "change-this-session-secret")

BASE_DIR = Path(__file__).resolve().parent
AVATAR_DIR = BASE_DIR / "uploads" / "avatars"
AVATAR_DIR.mkdir(parents=True, exist_ok=True)

MEDIA_DIR = Path("uploads/media")
MEDIA_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Messenger")
app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    same_site="lax",
    https_only=False,
)
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
app.mount("/uploads", StaticFiles(directory=BASE_DIR / "uploads"), name="uploads")


password_hash = PasswordHash.recommended()

class RegisterData(BaseModel):
    email: EmailStr
    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_]+$")
    password: str = Field(min_length=8, max_length=128)


class LoginData(BaseModel):
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=128)


class ChatCreateData(BaseModel):
    recipient_id: str


class MessageData(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    recipient_id: str | None = None


class ProfileUpdateData(BaseModel):
    username: str | None = Field(default=None, min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_]+$")
    description: str | None = Field(default=None, max_length=500)


def couch_auth():
    return httpx.BasicAuth(COUCHDB_USER, COUCHDB_PASSWORD)


async def couch_request(method: str, path: str, **kwargs):
    async with httpx.AsyncClient(
        base_url=COUCHDB_URL,
        auth=couch_auth(),
        timeout=10.0,
        trust_env=False,
    ) as client:
        response = await client.request(method, path, **kwargs)
    return response


async def find_user_by(field: str, value: str):
    response = await couch_request(
        "POST",
        f"/{DB_NAME}/_find",
        json={"selector": {"type": "user", field: value}, "limit": 1},
    )
    if response.status_code != 200:
        raise HTTPException(503, "Не удалось выполнить запрос к CouchDB")
    docs = response.json().get("docs", [])
    return docs[0] if docs else None


def make_chat_id(user_id_1: str, user_id_2: str) -> str:
    participants = sorted([user_id_1, user_id_2])
    pair = "|".join(participants)
    return "chat:" + hashlib.sha256(pair.encode()).hexdigest()


async def get_chat_document(chat_id: str):
    response = await couch_request("GET", f"/{DB_NAME}/{chat_id}")
    if response.status_code == 404:
        return None
    if response.status_code != 200:
        raise HTTPException(503, "Не удалось получить чат из CouchDB")
    return response.json()


@app.on_event("startup")
async def create_database():
    response = await couch_request("PUT", f"/{DB_NAME}")
    if response.status_code not in (201, 202, 412):
        raise RuntimeError(
            f"Не удалось создать базу CouchDB: {response.status_code} {response.text}"
        )

    indexes = [
        ({"type": "user", "username": "username"}, "users_by_username"),
        ({"type": "user", "email": "email"}, "users_by_email"),
        ({"type": "message", "chat_id": "chat_id"}, "messages_by_chat"),
    ]
    for fields, name in indexes:
        await couch_request(
            "POST",
            f"/{DB_NAME}/_index",
            json={"index": {"fields": list(fields.keys())}, "name": name, "type": "json"},
        )


@app.post("/api/chats/{chat_id}/media")
async def send_media(
    chat_id: str,
    request: Request,
    file: UploadFile = File(...)
):
    current_user_id = request.session.get("user_id")

    if not current_user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    chat = await get_chat_document(chat_id)

    if not chat:
        raise HTTPException(404, "Чат не найден")

    if current_user_id not in chat.get("participants", []):
        raise HTTPException(403, "Нет доступа к этому чату")

    allowed_types = {
        ".jpg": ("image/jpeg", "image"),
        ".jpeg": ("image/jpeg", "image"),
        ".png": ("image/png", "image"),
        ".webp": ("image/webp", "image"),

        ".mp4": ("video/mp4", "video"),
        ".webm": ("video/webm", "video"),

        ".ogg": ("audio/ogg", "voice"),
        ".mp3": ("audio/mpeg", "voice"),
        ".m4a": ("audio/mp4", "voice"),
        ".wav": ("audio/wav", "voice"),
    }

    extension = Path(file.filename or "").suffix.lower()

    if extension not in allowed_types:
        raise HTTPException(400, "Неподдерживаемый формат файла")

    expected_type, message_type = allowed_types[extension]

    # WebM может содержать как видео, так и аудио
    actual_type = (file.content_type or "").split(";")[0].lower()

    if extension == ".webm" and actual_type == "audio/webm":
        message_type = "voice"
        expected_type = "audio/webm"

    if actual_type != expected_type:
        raise HTTPException(400, "Некорректный тип файла")

    if message_type == "image":
        max_size = 10 * 1024 * 1024
    elif message_type == "video":
        max_size = 50 * 1024 * 1024
    else:
        max_size = 10 * 1024 * 1024

    content = await file.read(max_size + 1)

    if len(content) > max_size:
        raise HTTPException(413, "Файл слишком большой")

    valid_file = False

    if extension in (".jpg", ".jpeg"):
        valid_file = content.startswith(b"\xff\xd8\xff")

    elif extension == ".png":
        valid_file = content.startswith(b"\x89PNG\r\n\x1a\n")

    elif extension == ".webp":
        valid_file = (
            content.startswith(b"RIFF")
            and content[8:12] == b"WEBP"
        )

    elif extension == ".mp4":
        valid_file = content[4:8] == b"ftyp"

    elif extension == ".webm":
        valid_file = content.startswith(b"\x1a\x45\xdf\xa3")

    elif extension == ".ogg":
        valid_file = content.startswith(b"OggS")

    elif extension == ".mp3":
        valid_file = (
            content.startswith(b"ID3")
            or (
                len(content) >= 2
                and content[0] == 0xFF
                and (content[1] & 0xE0) == 0xE0
            )
        )

    elif extension == ".m4a":
        valid_file = content[4:8] == b"ftyp"

    elif extension == ".wav":
        valid_file = (
            content.startswith(b"RIFF")
            and content[8:12] == b"WAVE"
        )

    if not valid_file:
        raise HTTPException(400, "Файл повреждён или имеет неверный формат")

    file_id = str(uuid.uuid4())
    filename = f"{file_id}{extension}"
    file_path = MEDIA_DIR / filename

    with open(file_path, "wb") as output:
        output.write(content)

    document = {
        "_id": f"message:{uuid.uuid4()}",
        "type": "message",
        "chat_id": chat_id,
        "sender_id": current_user_id,
        "message_type": message_type,
        "file_url": f"/uploads/media/{filename}",
        "file_name": Path(file.filename or filename).name,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }

    response = await couch_request(
        "PUT",
        f"/{DB_NAME}/{document['_id']}",
        json=document
    )

    if response.status_code not in (201, 202):
        file_path.unlink(missing_ok=True)
        raise HTTPException(503, "Не удалось сохранить сообщение")

    return document

@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    if request.session.get("user_id"):
        return RedirectResponse("/app", status_code=303)
    return (BASE_DIR / "templates" / "index.html").read_text(encoding="utf-8")


@app.get("/register", response_class=HTMLResponse)
async def register_page():
    return (BASE_DIR / "templates" / "register.html").read_text(encoding="utf-8")


@app.get("/login", response_class=HTMLResponse)
async def login_page():
    return (BASE_DIR / "templates" / "login.html").read_text(encoding="utf-8")


@app.post("/api/register")
async def register(data: RegisterData, request: Request):
    username = data.username.strip().lower()
    email = str(data.email).strip().lower()

    if await find_user_by("username", username):
        raise HTTPException(409, "Этот логин уже занят")
    if await find_user_by("email", email):
        raise HTTPException(409, "Аккаунт с таким email уже существует")

    user_id = f"user:{uuid.uuid4()}"
    document = {
        "_id": user_id,
        "type": "user",
        "username": username,
        "email": email,
        "password_hash": password_hash.hash(data.password),
    }
    response = await couch_request("PUT", f"/{DB_NAME}/{user_id}", json=document)
    if response.status_code == 409:
        raise HTTPException(409, "Не удалось создать пользователя, попробуйте ещё раз")
    if response.status_code not in (201, 202):
        raise HTTPException(503, "Не удалось сохранить пользователя в CouchDB")

    request.session["user_id"] = user_id
    request.session["username"] = username
    return {"message": "Аккаунт создан", "redirect": "/app"}


@app.post("/api/login")
async def login(data: LoginData, request: Request):
    username = data.username.strip().lower()
    user = await find_user_by("username", username)
    if not user or not password_hash.verify(data.password, user["password_hash"]):
        raise HTTPException(401, "Неверный логин или пароль")

    request.session["user_id"] = user["_id"]
    request.session["username"] = user["username"]
    return {"message": "Вы успешно вошли", "redirect": "/app"}


@app.get("/app", response_class=HTMLResponse)
async def app_page(request: Request):
    if not request.session.get("user_id"):
        return RedirectResponse("/login", status_code=303)
    return (BASE_DIR / "templates" / "app.html").read_text(encoding="utf-8")


@app.get("/api/me")
async def get_current_user(request: Request):
    user_id = request.session.get("user_id")
    if not user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    response = await couch_request("GET", f"/{DB_NAME}/{user_id}")
    if response.status_code != 200:
        raise HTTPException(404, "Пользователь не найден")
    user = response.json()
    return {"id": user["_id"], "username": user["username"], "email": user["email"], "description": user.get("description", ""), "avatar": user.get("avatar")}


@app.get("/api/profile")
async def get_profile(request: Request):
    user_id = request.session.get("user_id")
    if not user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    response = await couch_request("GET", f"/{DB_NAME}/{user_id}")
    if response.status_code != 200:
        raise HTTPException(404, "Пользователь не найден")

    user = response.json()
    return {
        "id": user["_id"],
        "username": user["username"],
        "email": user.get("email", ""),
        "description": user.get("description", ""),
        "avatar": user.get("avatar"),
    }


@app.put("/api/profile")
async def update_profile(data: ProfileUpdateData, request: Request):
    user_id = request.session.get("user_id")
    if not user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    response = await couch_request("GET", f"/{DB_NAME}/{user_id}")
    if response.status_code != 200:
        raise HTTPException(404, "Пользователь не найден")
    user = response.json()

    if data.username is not None:
        username = data.username.strip().lower()
        existing_user = await find_user_by("username", username)
        if existing_user and existing_user["_id"] != user_id:
            raise HTTPException(409, "Этот логин уже занят")
        user["username"] = username
        request.session["username"] = username

    if data.description is not None:
        user["description"] = data.description.strip()

    save_response = await couch_request("PUT", f"/{DB_NAME}/{user_id}", json=user)
    if save_response.status_code not in (201, 202):
        raise HTTPException(503, "Не удалось сохранить профиль")

    return {
        "message": "Профиль обновлён",
        "username": user["username"],
        "description": user.get("description", ""),
        "avatar": user.get("avatar"),
    }


@app.post("/api/profile/avatar")
async def upload_avatar(request: Request, file: UploadFile = File(...)):
    user_id = request.session.get("user_id")
    if not user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    content = await file.read(5 * 1024 * 1024 + 1)
    if not content:
        raise HTTPException(400, "Файл пустой")
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "Размер аватарки не должен превышать 5 МБ")

    if content.startswith(b"\xff\xd8\xff"):
        extension = ".jpg"
    elif content.startswith(b"\x89PNG\r\n\x1a\n"):
        extension = ".png"
    elif len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        extension = ".webp"
    else:
        raise HTTPException(400, "Разрешены только изображения JPEG, PNG и WebP")

    user_response = await couch_request("GET", f"/{DB_NAME}/{user_id}")
    if user_response.status_code != 200:
        raise HTTPException(404, "Пользователь не найден")
    user = user_response.json()

    filename = f"{uuid.uuid4().hex}{extension}"
    file_path = AVATAR_DIR / filename
    file_path.write_bytes(content)
    avatar_url = f"/uploads/avatars/{filename}"
    old_avatar = user.get("avatar")
    user["avatar"] = avatar_url

    save_response = await couch_request("PUT", f"/{DB_NAME}/{user_id}", json=user)
    if save_response.status_code not in (201, 202):
        file_path.unlink(missing_ok=True)
        raise HTTPException(503, "Не удалось сохранить аватарку")

    if old_avatar and old_avatar.startswith("/uploads/avatars/"):
        old_path = (BASE_DIR / old_avatar.lstrip("/")).resolve()
        try:
            old_path.relative_to(AVATAR_DIR.resolve())
            if old_path.is_file() and old_path != file_path.resolve():
                old_path.unlink()
        except ValueError:
            pass

    return {"message": "Аватарка обновлена", "avatar": avatar_url}


@app.get("/api/users/search")
async def search_users(
    request: Request,
    username: str = Query(..., min_length=3, max_length=32)
):
    current_user_id = request.session.get("user_id")

    if not current_user_id:
        raise HTTPException(status_code=401, detail="Не авторизован")

    pattern = f"(?i).*{re.escape(username.strip())}.*"

    response = await couch_request(
        "POST",
        f"/{DB_NAME}/_find",
        json={
            "selector": {
                "type": "user",
                "username": {
                    "$regex": pattern
                }
            },
            "fields": ["_id", "username", "avatar"],
            "limit": 20
        }
    )

    if response.status_code != 200:
        raise HTTPException(status_code=500, detail="Ошибка поиска")

    users = response.json().get("docs", [])

    return [
        {
            "id": user["_id"],
            "username": user["username"],
            "avatar": user.get("avatar")
        }
        for user in users
        if user["_id"] != current_user_id
    ]
    
@app.get("/api/users/{user_id}/profile")
async def get_user_profile(user_id: str, request: Request):
    if not request.session.get("user_id"):
        raise HTTPException(401, "Необходимо войти в аккаунт")

    response = await couch_request("GET", f"/{DB_NAME}/{user_id}")

    if response.status_code != 200:
        raise HTTPException(404, "Пользователь не найден")

    user = response.json()

    if user.get("type") != "user":
        raise HTTPException(404, "Пользователь не найден")

    return {
        "id": user["_id"],
        "username": user["username"],
        "description": user.get("description", ""),
        "avatar": user.get("avatar")
    }

@app.get("/api/chats")
async def get_chats(request: Request):
    current_user_id = request.session.get("user_id")
    if not current_user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    response = await couch_request(
        "POST",
        f"/{DB_NAME}/_find",
        json={
            "selector": {"type": "message"},
            "fields": ["chat_id", "text", "created_at", "sender_id"],
            "limit": 10000,
        },
    )
    if response.status_code != 200:
        raise HTTPException(503, "Не удалось загрузить список чатов")

    # Чат попадает в список только после появления хотя бы одного сообщения.
    latest_by_chat = {}
    for message in response.json().get("docs", []):
        chat_id = message["chat_id"]
        if chat_id not in latest_by_chat or message["created_at"] > latest_by_chat[chat_id]["created_at"]:
            latest_by_chat[chat_id] = message

    chats = []
    for chat_id, latest in latest_by_chat.items():
        chat = await get_chat_document(chat_id)
        if not chat or current_user_id not in chat.get("participants", []):
            continue

        other_id = next((uid for uid in chat["participants"] if uid != current_user_id), None)
        if not other_id:
            continue
        other_response = await couch_request("GET", f"/{DB_NAME}/{other_id}")
        if other_response.status_code != 200:
            continue
        other_user = other_response.json()

        chats.append({
            "id": chat_id,
            "user_id": other_id,
            "username": other_user.get("username", "Неизвестный пользователь"),
            "avatar": other_user.get("avatar"),
            "last_message": latest["text"],
            "last_message_at": latest["created_at"],
        })

    chats.sort(key=lambda item: item["last_message_at"], reverse=True)
    return chats


@app.post("/api/chats")
async def open_chat(data: ChatCreateData, request: Request):
    current_user_id = request.session.get("user_id")
    if not current_user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    recipient_id = data.recipient_id
    if recipient_id == current_user_id:
        raise HTTPException(400, "Нельзя создать чат с самим собой")

    user_response = await couch_request("GET", f"/{DB_NAME}/{recipient_id}")
    if user_response.status_code != 200 or user_response.json().get("type") != "user":
        raise HTTPException(404, "Пользователь не найден")

    # Возвращаем постоянный ID диалога, но пока НЕ сохраняем чат в CouchDB.
    chat_id = make_chat_id(current_user_id, recipient_id)
    return {"id": chat_id, "username": user_response.json()["username"], "user_id": recipient_id}


@app.get("/api/chats/{chat_id}/messages")
async def get_messages(chat_id: str, request: Request):
    current_user_id = request.session.get("user_id")
    if not current_user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    chat = await get_chat_document(chat_id)
    if not chat:
        return []

    if current_user_id not in chat.get("participants", []):
        raise HTTPException(403, "Нет доступа к этому чату")

    response = await couch_request(
        "POST",
        f"/{DB_NAME}/_find",
        json={
            "selector": {"type": "message", "chat_id": chat_id},
            "fields": [
                "_id",
                "chat_id",
                "sender_id",
                "text",
                "message_type",
                "file_url",
                "file_name",
                "created_at"
            ],
            "limit": 500,
        },
    )

    if response.status_code != 200:
        raise HTTPException(503, "Не удалось загрузить сообщения")

    messages = response.json().get("docs", [])
    messages.sort(key=lambda message: message["created_at"])

    return messages

@app.post("/api/chats/{chat_id}/messages")
async def send_message(chat_id: str, data: MessageData, request: Request):
    current_user_id = request.session.get("user_id")
    if not current_user_id:
        raise HTTPException(401, "Необходимо войти в аккаунт")

    message_text = data.text.strip()
    if not message_text:
        raise HTTPException(400, "Сообщение не может быть пустым")

    chat = await get_chat_document(chat_id)
    if not chat:
        # Первый отправитель создаёт чат непосредственно перед сохранением первого сообщения.
        recipient_id = data.recipient_id
        if not recipient_id or recipient_id == current_user_id:
            raise HTTPException(400, "Не указан получатель сообщения")
        if make_chat_id(current_user_id, recipient_id) != chat_id:
            raise HTTPException(400, "Некорректный идентификатор чата")

        recipient_response = await couch_request("GET", f"/{DB_NAME}/{recipient_id}")
        if recipient_response.status_code != 200 or recipient_response.json().get("type") != "user":
            raise HTTPException(404, "Пользователь не найден")

        participants = sorted([current_user_id, recipient_id])
        chat = {
            "_id": chat_id,
            "type": "chat",
            "participants": participants,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        create_response = await couch_request("PUT", f"/{DB_NAME}/{chat_id}", json=chat)
        if create_response.status_code not in (201, 202, 409):
            raise HTTPException(503, "Не удалось создать чат")
        if create_response.status_code == 409:
            chat = await get_chat_document(chat_id)

    if current_user_id not in chat.get("participants", []):
        raise HTTPException(403, "Нет доступа к этому чату")

    message_id = f"message:{uuid.uuid4()}"
    document = {
        "_id": message_id,
        "type": "message",
        "chat_id": chat_id,
        "sender_id": current_user_id,
        "text": message_text,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    response = await couch_request("PUT", f"/{DB_NAME}/{message_id}", json=document)
    if response.status_code not in (201, 202):
        raise HTTPException(503, "Не удалось отправить сообщение")
    return document


@app.get("/api/logout")
async def logout(request: Request):
    request.session.clear()
    return RedirectResponse("/", status_code=303)


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
