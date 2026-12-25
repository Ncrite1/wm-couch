
const usersList = document.getElementById("users-list");
const searchInput = document.getElementById("user-search");
const searchResults = document.getElementById("search-results");
const currentUser = document.getElementById("current-user");

const emptyChat = document.getElementById("empty-chat");
const activeChat = document.getElementById("active-chat");
const chatUsername = document.getElementById("chat-username");

const messagesContainer = document.getElementById("chat-messages");
const messageInput = document.getElementById("message-text");
const sendButton = document.getElementById("send-button");

// Элементы профиля
const profileButton = document.getElementById("profile-button");
const profileModal = document.getElementById("profile-modal");
const closeProfileButton = document.getElementById("close-profile-button");
const profileUsername = document.getElementById("profile-username");
const profileDescription = document.getElementById("profile-description");
const profileAvatar = document.getElementById("profile-avatar-preview");
const profileAvatarInput = document.getElementById("profile-avatar-input");
const saveProfileButton = document.getElementById("save-profile-button");
const profileError = document.getElementById("profile-error");
const profileSuccess = document.getElementById("profile-success");

const chatUserAvatar = document.getElementById("chat-user-avatar");
const chatProfileButton = document.getElementById("chat-profile-button");

const userProfileModal = document.getElementById("user-profile-modal");
const closeUserProfileButton = document.getElementById("close-user-profile");

const viewUserAvatar = document.getElementById("view-user-avatar");
const viewUserUsername = document.getElementById("view-user-username");
const viewUserDescription = document.getElementById("view-user-description");

const attachButton = document.getElementById("attach-button");
const mediaInput = document.getElementById("media-input");

const attachmentPreview = document.getElementById("attachment-preview");
const attachmentPreviewContent = document.getElementById("attachment-preview-content");
const attachmentName = document.getElementById("attachment-name");

const removeAttachmentButton = document.getElementById("remove-attachment");
const sendAttachmentButton = document.getElementById("send-attachment");

const imageLightbox = document.getElementById("image-lightbox");
const lightboxImage = document.getElementById("lightbox-image");
const closeLightboxButton = document.getElementById("close-lightbox");

const voiceButton = document.getElementById("voice-button");
const voiceRecordingStatus = document.getElementById("voice-recording-status");

const voicePreview = document.getElementById("voice-preview");
const voicePreviewAudio = document.getElementById("voice-preview-audio");

const continueVoiceButton = document.getElementById("continue-voice-button");
const deleteVoiceButton = document.getElementById("delete-voice-button");
const sendVoiceButton = document.getElementById("send-voice-button");

let voiceMimeType = "";
let voicePreviewUrl = null;
let voiceCancelled = false;

let mediaRecorder = null;
let voiceStream = null;
let voiceChunks = [];
let voicePressActive = false;
let voiceChatId = null;

let selectedMediaFile = null;
let previewObjectUrl = null;

const DEFAULT_AVATAR =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'%3E%3Crect width='120' height='120' rx='60' fill='%23eef0f6'/%3E%3Ccircle cx='60' cy='43' r='22' fill='%23a1a9b8'/%3E%3Cpath d='M20 110c2-25 18-38 40-38s38 13 40 38' fill='%23a1a9b8'/%3E%3C/svg%3E";

let currentUserId = null;
let selectedChatId = null;
let selectedUserId = null;
let searchTimeout = null;
let searchRequestNumber = 0;

let messagePolling = null;
let loadedMessageIds = new Set();
let loadingChats = new Set();


// Получение текущего пользователя
async function loadCurrentUser() {
    const response = await fetch("/api/me");

    if (!response.ok) {
        location.href = "/login";
        return;
    }

    const user = await response.json();

    currentUserId = user.id;
    currentUser.textContent = user.username;
}


// Загрузка только существующих переписок
async function loadChats() {
    const response = await fetch("/api/chats");

    if (!response.ok) {
        usersList.textContent = "Не удалось загрузить чаты";
        return;
    }

    const chats = await response.json();

    usersList.innerHTML = "";

    if (chats.length === 0) {
        usersList.innerHTML =
            "<p class='muted'>У вас пока нет переписок</p>";
        return;
    }

    chats.forEach(chat => {
        const element = document.createElement("button");
        element.className = "user-item";

        const avatar = document.createElement("img");
        avatar.className = "user-avatar";
        avatar.src = chat.avatar || DEFAULT_AVATAR;
        avatar.alt = "Аватар";

        const info = document.createElement("div");
        info.className = "user-info";

        const username = document.createElement("div");
        username.textContent = chat.username;

        const lastMessage = document.createElement("small");
        lastMessage.textContent = chat.last_message;

        info.appendChild(username);
        info.appendChild(lastMessage);

        element.appendChild(avatar);
        element.appendChild(info);

        if (chat.id === selectedChatId) {
            element.classList.add("selected");
        }

        element.addEventListener("click", () => {
            selectUser({
                id: chat.user_id,
                username: chat.username,
                avatar: chat.avatar
            }, chat.id);
        });

        usersList.appendChild(element);
    });
}


// Поиск пользователя по логину
async function searchUsers() {
    const username = searchInput.value.trim();
    const requestNumber = ++searchRequestNumber;

    searchResults.innerHTML = "";

    if (username.length < 3) {
        if (username.length > 0) {
            searchResults.textContent = "Введите минимум 3 символа";
        }
        return;
    }

    try {
        const response = await fetch(
            `/api/users/search?username=${encodeURIComponent(username)}`
        );

        if (!response.ok) {
            throw new Error("Ошибка поиска");
        }

        const users = await response.json();

        if (requestNumber !== searchRequestNumber) {
            return;
        }

        if (users.length === 0) {
            searchResults.textContent = "Пользователи не найдены";
            return;
        }

        users.forEach(user => {
            const element = document.createElement("button");
            element.className = "user-item";

            const avatar = document.createElement("img");
            avatar.className = "user-avatar";
            avatar.src = user.avatar || DEFAULT_AVATAR;
            avatar.alt = "Аватар";

            const username = document.createElement("span");
            username.textContent = user.username;

            element.appendChild(avatar);
            element.appendChild(username);

            element.addEventListener("click", () => {
                selectUser(user);
            });

            searchResults.appendChild(element);
        });

    } catch (error) {
        if (requestNumber === searchRequestNumber) {
            searchResults.textContent = error.message;
        }
    }
}


// Обработка ввода в поиск
searchInput.addEventListener("input", () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(searchUsers, 250);
});


// Открытие диалога
async function selectUser(user, existingChatId = null) {
    if (voicePressActive || mediaRecorder) {
        voicePressActive = false;

        if (mediaRecorder && mediaRecorder.state === "recording") {
            mediaRecorder.stop();
        }
    }
    stopMessagePolling();
    loadedMessageIds.clear();
    selectedUserId = user.id;
    selectedChatId = null;

    emptyChat.classList.add("hidden");
    activeChat.classList.remove("hidden");

    chatUsername.textContent = user.username;
    chatUserAvatar.src = user.avatar || DEFAULT_AVATAR;
    messagesContainer.innerHTML = "<p></p>";

    messageInput.disabled = true;
    sendButton.disabled = true;

    voiceButton.disabled = true;

    try {
        let chatId = existingChatId;

        if (!chatId) {
            const response = await fetch("/api/chats", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    recipient_id: user.id
                })
            });

            if (!response.ok) {
                throw new Error("Не удалось открыть диалог");
            }

            const chat = await response.json();
            chatId = chat.id;
        }

        selectedChatId = chatId;

        await loadMessages();

        startMessagePolling();

        messageInput.disabled = false;
        sendButton.disabled = false;

        voiceButton.disabled = false;

        document.querySelectorAll(".user-item").forEach(item => {
            item.classList.remove("selected");
        });

    } catch (error) {
        messagesContainer.textContent = error.message;
    }
}

function addMessage(message) {
    const element = document.createElement("div");
    element.className = "message";

    if (message.sender_id === currentUserId) {
        element.classList.add("own");
    }

    const type = message.message_type || "text";

    if (type === "image") {
        const image = document.createElement("img");

        image.src = message.file_url;
        image.alt = message.file_name || "Изображение";
        image.className = "message-image";

        image.addEventListener("click", () => {
            lightboxImage.src = image.src;
            imageLightbox.classList.remove("hidden");
        });

        element.appendChild(image);

    } else if (type === "video") {
        const video = document.createElement("video");

        video.src = message.file_url;
        video.controls = true;
        video.className = "message-video";

        element.appendChild(video);

    } else if (type === "voice") {
        const audio = document.createElement("audio");

        audio.src = message.file_url;
        audio.controls = true;
        audio.className = "message-audio";
        audio.preload = "metadata";

        element.appendChild(audio);
    } else {
        const text = document.createElement("div");

        text.className = "message-text";
        text.textContent = message.text;

        element.appendChild(text);
    }

    const time = document.createElement("div");
    time.className = "message-time";

    time.textContent = new Date(
        message.created_at
    ).toLocaleString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit"
    });

    element.appendChild(time);
    messagesContainer.appendChild(element);
}

// Загрузка сообщений
async function loadMessages() {
    if (!selectedChatId) {
        return;
    }

    const chatId = selectedChatId;

    if (loadingChats.has(chatId)) {
        return;
    }

    loadingChats.add(chatId);

    try {
        const response = await fetch(
            `/api/chats/${encodeURIComponent(chatId)}/messages`
        );

        if (!response.ok) {
            throw new Error("Не удалось загрузить сообщения");
        }

        const messages = await response.json();

        if (chatId !== selectedChatId) {
            return;
        }

        // Проверяем, находится ли пользователь внизу чата
        const isAtBottom =
            messagesContainer.scrollHeight -
            messagesContainer.scrollTop -
            messagesContainer.clientHeight < 100;

        let hasNewMessages = false;

        messages.forEach(message => {
            const messageId = message._id;

            if (!loadedMessageIds.has(messageId)) {
                loadedMessageIds.add(messageId);
                hasNewMessages = true;

                const emptyMessage = messagesContainer.querySelector(
                    ".empty-messages"
                );

                if (emptyMessage) {
                    emptyMessage.remove();
                }

                addMessage(message);
            }
        });

        if (messages.length === 0 && loadedMessageIds.size === 0) {
            messagesContainer.innerHTML =
                "<p class='empty-messages'>Сообщений пока нет. Напишите первым!</p>";
        }

        // Прокручиваем вниз только если пользователь уже был внизу
        if (hasNewMessages && isAtBottom) {
            messagesContainer.scrollTop =
                messagesContainer.scrollHeight;
        }

    } finally {
        loadingChats.delete(chatId);
    }
}

function startMessagePolling() {
    stopMessagePolling();

    messagePolling = setInterval(() => {
        loadMessages().catch(error => {
            console.error("Ошибка обновления сообщений:", error);
        });
    }, 2000);
}


function stopMessagePolling() {
    if (messagePolling) {
        clearInterval(messagePolling);
        messagePolling = null;
    }
}

// Отправка сообщения
async function sendMessage() {
    const text = messageInput.value.trim();

    if (!text || !selectedChatId || !selectedUserId) {
        return;
    }

    const chatId = selectedChatId;
    const recipientId = selectedUserId;

    sendButton.disabled = true;

    try {
        const response = await fetch(
            `/api/chats/${encodeURIComponent(chatId)}/messages`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    text: text,
                    recipient_id: recipientId
                })
            }
        );

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || "Не удалось отправить сообщение");
        }

        messageInput.value = "";

        if (chatId === selectedChatId) {
            await loadMessages();
            await loadChats();
        }

    } catch (error) {
        alert(error.message);
    } finally {
        sendButton.disabled = false;
    }
}

// Предпросмотр выбранного файла
function showAttachmentPreview(file) {
    selectedMediaFile = file;

    if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
    }

    previewObjectUrl = URL.createObjectURL(file);

    attachmentPreviewContent.innerHTML = "";

    const isImage = file.type.startsWith("image/");

    if (isImage) {
        const image = document.createElement("img");

        image.src = previewObjectUrl;
        image.className = "attachment-thumbnail";

        attachmentPreviewContent.appendChild(image);

    } else {
        const video = document.createElement("video");

        video.src = previewObjectUrl;
        video.className = "attachment-thumbnail";
        video.muted = true;
        video.controls = true;

        attachmentPreviewContent.appendChild(video);
    }

    attachmentName.textContent =
        `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} МБ)`;

    attachmentPreview.classList.remove("hidden");
}


// Очистка выбранного файла
function clearAttachmentPreview() {
    selectedMediaFile = null;

    if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
        previewObjectUrl = null;
    }

    mediaInput.value = "";
    attachmentPreviewContent.innerHTML = "";
    attachmentName.textContent = "";

    attachmentPreview.classList.add("hidden");
}


// Отправка выбранного файла
async function sendMedia() {
    if (!selectedMediaFile || !selectedChatId) {
        return;
    }

    const file = selectedMediaFile;
    const chatId = selectedChatId;

    const formData = new FormData();
    formData.append("file", file);

    sendAttachmentButton.disabled = true;

    try {
        const response = await fetch(
            `/api/chats/${encodeURIComponent(chatId)}/media`,
            {
                method: "POST",
                body: formData
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.detail || "Не удалось отправить файл"
            );
        }

        clearAttachmentPreview();

        if (chatId === selectedChatId) {
            await loadMessages();
            await loadChats();
        }

    } catch (error) {
        alert(error.message);

    } finally {
        sendAttachmentButton.disabled = false;
    }
}

// Начало записи голосового сообщения
async function startVoiceRecording() {
    if (!selectedChatId) return;

    try {
        if (!voiceStream) {
            voiceStream = await navigator.mediaDevices.getUserMedia({
                audio: true
            });

            if (!voicePressActive) {
                voiceStream.getTracks().forEach(track => track.stop());
                voiceStream = null;
                return;
            }

            const supportedTypes = [
                "audio/webm;codecs=opus",
                "audio/webm",
                "audio/ogg;codecs=opus"
            ];
            voiceCancelled = false;

            voiceMimeType = supportedTypes.find(type =>
                MediaRecorder.isTypeSupported(type)
            ) || "";

            mediaRecorder = voiceMimeType
                ? new MediaRecorder(voiceStream, { mimeType: voiceMimeType })
                : new MediaRecorder(voiceStream);

            voiceChunks = [];
            voiceChatId = selectedChatId;

            mediaRecorder.addEventListener("dataavailable", event => {
                if (event.data.size > 0 && !voiceCancelled) {
                    voiceChunks.push(event.data);

                    if (mediaRecorder.state === "paused") {
                        showVoicePreview();
                    }
                }
            });
        }

        if (voiceChatId !== selectedChatId) {
            cancelVoiceRecording();
            return;
        }

        if (!mediaRecorder) return;

        if (mediaRecorder.state === "inactive") {
            mediaRecorder.start();
        } else if (mediaRecorder.state === "paused") {
            mediaRecorder.resume();
        }

        voicePreview.classList.add("hidden");
        voiceRecordingStatus.classList.remove("hidden");
        voiceButton.classList.add("recording");

    } catch (error) {
        console.error("Ошибка записи:", error);

        cancelVoiceRecording();

        alert("Не удалось получить доступ к микрофону.");
    }
}


// Остановка записи с возможностью продолжения
function stopVoiceRecording() {
    voicePressActive = false;

    if (mediaRecorder && mediaRecorder.state === "recording") {
        mediaRecorder.pause();
        mediaRecorder.requestData();
    }
}


// Показ предпрослушивания
function showVoicePreview() {
    if (voiceChunks.length === 0) return;

    if (voicePreviewUrl) {
        URL.revokeObjectURL(voicePreviewUrl);
    }

    const blob = new Blob(voiceChunks, {
        type: mediaRecorder.mimeType
    });

    voicePreviewUrl = URL.createObjectURL(blob);
    voicePreviewAudio.src = voicePreviewUrl;

    voicePreview.classList.remove("hidden");
    voiceRecordingStatus.classList.add("hidden");
    voiceButton.classList.remove("recording");
}


// Продолжить запись
continueVoiceButton.addEventListener("click", () => {
    if (!mediaRecorder || mediaRecorder.state !== "paused") {
        return;
    }

    mediaRecorder.resume();

    voicePreview.classList.add("hidden");
    voiceRecordingStatus.classList.remove("hidden");
    voiceButton.classList.add("recording");
});


// Удалить запись
function cancelVoiceRecording() {
    voiceCancelled = true;
    voicePressActive = false;

    if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.stop();
    }

    if (voiceStream) {
        voiceStream.getTracks().forEach(track => track.stop());
    }

    if (voicePreviewUrl) {
        URL.revokeObjectURL(voicePreviewUrl);
        voicePreviewUrl = null;
    }

    mediaRecorder = null;
    voiceStream = null;
    voiceChunks = [];
    voiceMimeType = "";
    voiceChatId = null;

    voicePreviewAudio.pause();
    voicePreviewAudio.removeAttribute("src");
    voicePreviewAudio.load();

    voicePreview.classList.add("hidden");
    voiceRecordingStatus.classList.add("hidden");
    voiceButton.classList.remove("recording");
}


deleteVoiceButton.addEventListener("click", () => {
    cancelVoiceRecording();
});


// Отправить готовую запись
async function sendVoiceMessage() {
    if (!mediaRecorder || voiceChunks.length === 0 || !voiceChatId) {
        return;
    }

    const chatId = voiceChatId;

    sendVoiceButton.disabled = true;
    continueVoiceButton.disabled = true;
    deleteVoiceButton.disabled = true;

    try {
        // Если запись на паузе, завершаем её
        if (mediaRecorder.state === "paused") {
            await new Promise(resolve => {
                mediaRecorder.addEventListener("stop", resolve, { once: true });
                mediaRecorder.stop();
            });
        }

        const blob = new Blob(voiceChunks, {
            type: mediaRecorder.mimeType
        });

        const extension = mediaRecorder.mimeType.includes("ogg")
            ? ".ogg"
            : ".webm";

        const file = new File(
            [blob],
            `voice-${Date.now()}${extension}`,
            { type: mediaRecorder.mimeType }
        );

        const formData = new FormData();
        formData.append("file", file);

        const response = await fetch(
            `/api/chats/${encodeURIComponent(chatId)}/media`,
            {
                method: "POST",
                body: formData
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.detail || "Не удалось отправить голосовое сообщение");
        }

        cancelVoiceRecording();

        if (chatId === selectedChatId) {
            await loadMessages();
            await loadChats();
        }

    } catch (error) {
        console.error("Ошибка отправки голосового сообщения:", error);
        alert(error.message);

    } finally {
        sendVoiceButton.disabled = false;
        continueVoiceButton.disabled = false;
        deleteVoiceButton.disabled = false;
    }
}


sendVoiceButton.addEventListener("click", sendVoiceMessage);
// Запись при удержании кнопки
voiceButton.addEventListener("pointerdown", event => {
    event.preventDefault();

    if (!selectedChatId || voicePressActive) {
        return;
    }

    voicePressActive = true;

    voiceButton.setPointerCapture(event.pointerId);

    startVoiceRecording();
});


// Отпускание кнопки завершает запись
voiceButton.addEventListener("pointerup", () => {
    stopVoiceRecording();
});


// Отмена нажатия
voiceButton.addEventListener("pointercancel", () => {
    stopVoiceRecording();
});


// Запрет контекстного меню при долгом нажатии
voiceButton.addEventListener("contextmenu", event => {
    event.preventDefault();
});

// Открытие выбора файла
attachButton.addEventListener("click", () => {
    if (selectedChatId) {
        mediaInput.click();
    }
});


// Выбор файла
mediaInput.addEventListener("change", () => {
    const file = mediaInput.files[0];

    if (file) {
        showAttachmentPreview(file);
    }
});


// Отмена прикрепления
removeAttachmentButton.addEventListener("click", clearAttachmentPreview);


// Подтверждение отправки
sendAttachmentButton.addEventListener("click", sendMedia);

// Кнопка отправки
sendButton.addEventListener("click", sendMessage);


// Отправка по Enter
messageInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        sendMessage();
    }
});


// Выход из аккаунта
document.getElementById("logout-button").addEventListener("click", () => {
    location.href = "/api/logout";
});


// ==============================
// Работа с профилем
// ==============================


// Показать ошибку
function showProfileError(message) {
    profileError.textContent = message;
    profileSuccess.textContent = "";
}


// Показать успешное сообщение
function showProfileSuccess(message) {
    profileSuccess.textContent = message;
    profileError.textContent = "";
}


// Открытие окна профиля
async function openProfile() {
    profileModal.classList.remove("hidden");

    profileError.textContent = "";
    profileSuccess.textContent = "";

    profileUsername.value = "";
    profileDescription.value = "";
    profileAvatar.src = DEFAULT_AVATAR;

    try {
        const response = await fetch("/api/profile");

        if (!response.ok) {
            throw new Error("Не удалось загрузить профиль");
        }

        const profile = await response.json();

        profileUsername.value = profile.username || "";
        profileDescription.value = profile.description || "";

        profileAvatar.src = profile.avatar
            ? profile.avatar
            : DEFAULT_AVATAR;

    } catch (error) {
        showProfileError(error.message);
    }
}


// Закрытие окна профиля
function closeProfile() {
    profileModal.classList.add("hidden");
    profileAvatarInput.value = "";
    profileError.textContent = "";
    profileSuccess.textContent = "";
}


profileButton.addEventListener("click", openProfile);
closeProfileButton.addEventListener("click", closeProfile);


// Закрытие при нажатии на фон
profileModal.addEventListener("click", event => {
    if (event.target === profileModal) {
        closeProfile();
    }
});


// Закрытие по Escape
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !profileModal.classList.contains("hidden")) {
        closeProfile();
    }
});


// Выбор и загрузка аватарки
profileAvatarInput.addEventListener("change", async () => {
    const file = profileAvatarInput.files[0];

    if (!file) {
        return;
    }

    const allowedTypes = [
        "image/jpeg",
        "image/png",
        "image/webp"
    ];

    if (!allowedTypes.includes(file.type)) {
        showProfileError("Разрешены только JPG, PNG и WebP");
        profileAvatarInput.value = "";
        return;
    }

    if (file.size > 5 * 1024 * 1024) {
        showProfileError("Размер изображения не должен превышать 5 МБ");
        profileAvatarInput.value = "";
        return;
    }

    const previousAvatar = profileAvatar.src;

    // Предварительный просмотр
    const previewUrl = URL.createObjectURL(file);
    profileAvatar.src = previewUrl;

    const formData = new FormData();
    formData.append("file", file);

    try {
        const response = await fetch("/api/profile/avatar", {
            method: "POST",
            body: formData
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.detail || "Не удалось загрузить аватар");
        }

        profileAvatar.src = result.avatar
            ? `${result.avatar}?t=${Date.now()}`
            : previousAvatar;

        showProfileSuccess("Аватар успешно обновлён");

    } catch (error) {
        profileAvatar.src = previousAvatar;
        showProfileError(error.message);

    } finally {
        URL.revokeObjectURL(previewUrl);
        profileAvatarInput.value = "";
    }
});


// Сохранение логина и описания
saveProfileButton.addEventListener("click", async () => {
    const username = profileUsername.value.trim();
    const description = profileDescription.value.trim();

    profileError.textContent = "";
    profileSuccess.textContent = "";

    if (username.length < 3 || username.length > 32) {
        showProfileError("Логин должен содержать от 3 до 32 символов");
        return;
    }

    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
        showProfileError("Логин может содержать только латинские буквы, цифры и _");
        return;
    }

    if (description.length > 500) {
        showProfileError("Описание не должно превышать 500 символов");
        return;
    }

    saveProfileButton.disabled = true;
    saveProfileButton.textContent = "Сохранение...";

    try {
        const response = await fetch("/api/profile", {
            method: "PUT",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                username: username,
                description: description
            })
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.detail || "Не удалось сохранить профиль");
        }

        currentUser.textContent = result.username;
        profileUsername.value = result.username;
        profileDescription.value = result.description || "";

        showProfileSuccess("Изменения успешно сохранены");

    } catch (error) {
        showProfileError(error.message);

    } finally {
        saveProfileButton.disabled = false;
        saveProfileButton.textContent = "Сохранить изменения";
    }
});

// ==============================
// Просмотр профиля собеседника
// ==============================

async function openUserProfile() {
    if (!selectedUserId) {
        return;
    }

    userProfileModal.classList.remove("hidden");

    viewUserUsername.textContent = "Загрузка...";
    viewUserDescription.textContent = "";
    viewUserAvatar.src = DEFAULT_AVATAR;

    try {
        const response = await fetch(
            `/api/users/${encodeURIComponent(selectedUserId)}/profile`
        );

        if (!response.ok) {
            throw new Error("Не удалось загрузить профиль");
        }

        const user = await response.json();

        // Проверяем, что пользователь не переключился
        // на другой чат во время загрузки профиля.
        if (user.id !== selectedUserId) {
            return;
        }

        viewUserUsername.textContent = user.username;
        viewUserDescription.textContent = user.description || "";
        viewUserAvatar.src = user.avatar || DEFAULT_AVATAR;

    } catch (error) {
        viewUserUsername.textContent = "Ошибка";
        viewUserDescription.textContent = error.message;
    }
}


// Нажатие на логин или аватарку в заголовке чата
chatProfileButton.addEventListener("click", openUserProfile);


// Закрытие окна
closeUserProfileButton.addEventListener("click", () => {
    userProfileModal.classList.add("hidden");
});


// Закрытие при нажатии на фон
userProfileModal.addEventListener("click", event => {
    if (event.target === userProfileModal) {
        userProfileModal.classList.add("hidden");
    }
});


// Закрытие по Escape
document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        userProfileModal.classList.add("hidden");
    }
});

function closeImageLightbox() {
    imageLightbox.classList.add("hidden");
    lightboxImage.src = "";
}

closeLightboxButton.addEventListener("click", closeImageLightbox);

imageLightbox.addEventListener("click", event => {
    if (event.target === imageLightbox) {
        closeImageLightbox();
    }
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        closeImageLightbox();
    }
});


// ==============================
// Запуск приложения
// ==============================

async function init() {
    await loadCurrentUser();

    if (currentUserId) {
        await loadChats();
    }
}

init();
