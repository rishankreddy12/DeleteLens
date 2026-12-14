const alertBox = document.querySelector("[role=alert]");
function notice(text) {
  alertBox.hidden = false;
  alertBox.textContent = text;
}
if (location.search === "?error")
  notice("Sign-in failed. Check your password.");
if (location.search === "?wait")
  notice("Too many attempts. Wait one minute before retrying.");
fetch("/session/token")
  .then((response) => response.json())
  .then(({ token }) => {
    document.querySelector("[name=_csrf]").value = token;
    document.querySelector("button").disabled = false;
  })
  .catch(() => notice("Could not start a session. Reload this page."));
const form = document.querySelector("form");
const submit = form.querySelector("button");
form.addEventListener("submit", () => {
  submit.disabled = true;
  submit.setAttribute("aria-busy", "true");
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted && submit.hasAttribute("aria-busy")) {
    submit.disabled = false;
    submit.removeAttribute("aria-busy");
  }
});
