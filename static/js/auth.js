async function submitAuthForm(form, endpoint) {
  const message = document.getElementById("form-message");
  const button = form.querySelector("button[type='submit']");
  const formData = new FormData(form);
  const payload = Object.fromEntries(formData.entries());

  message.textContent = "";
  message.className = "message";
  button.disabled = true;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.detail || "Произошла ошибка");
    }

    message.textContent = result.message;
    message.classList.add("success");
    window.location.href = result.redirect;
  } catch (error) {
    message.textContent = error.message;
    message.classList.add("error");
  } finally {
    button.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const registerForm = document.getElementById("register-form");
  const loginForm = document.getElementById("login-form");

  if (registerForm) {
    registerForm.addEventListener("submit", event => {
      event.preventDefault();
      submitAuthForm(registerForm, "/api/register");
    });
  }

  if (loginForm) {
    loginForm.addEventListener("submit", event => {
      event.preventDefault();
      submitAuthForm(loginForm, "/api/login");
    });
  }
});
