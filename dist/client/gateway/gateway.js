(() => {
  "use strict";

  const panel = document.getElementById("gateway-panel");
  const statusText = document.getElementById("gateway-status");
  const signIn = document.getElementById("sign-in");
  const retry = document.getElementById("retry");
  const enter = document.getElementById("enter");
  const signOut = document.getElementById("sign-out");
  const { signInUrl, signOutUrl, gameUrl } = document.documentElement.dataset;
  const timeoutMs = 10000;
  let pending = null;
  let state = "checking";

  class GatewayError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  function show(next, message) {
    state = next;
    panel.dataset.state = next;
    panel.setAttribute("aria-busy", String(next === "checking"));
    statusText.textContent = message;

    signIn.hidden = next !== "sign-in";
    retry.hidden = next !== "error" && next !== "denied";
    enter.hidden = next !== "ready";
    signOut.hidden = next !== "ready";

    if (next === "ready") enter.href = gameUrl;
    else enter.removeAttribute("href");
  }

  async function getJson(url, userId) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { Accept: "application/json" };
      if (userId) headers["X-Game-Account"] = userId;
      const response = await fetch(url, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
        headers,
        signal: controller.signal
      });
      if (response.status === 401 || response.type === "opaqueredirect") {
        throw new GatewayError("sign-in");
      }
      if (response.status === 403) throw new GatewayError("denied");
      if (response.status === 503) {const body=await response.json().catch(()=>({}));if(body.code==="maintenance")throw new GatewayError("maintenance");}
      if (response.status === 409) throw new GatewayError("account_changed");
      if (!response.ok || !/\bapplication\/json\b/i.test(response.headers.get("content-type") || "")) {
        throw new GatewayError("service");
      }
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getSession() {
    const session = await getJson("/api/game/session");
    if (session?.authenticated === false) throw new GatewayError("sign-in");
    if (session?.authenticated !== true || typeof session.userId !== "string" || !session.userId.trim()) {
      throw new GatewayError("service");
    }
    return session;
  }

  async function getSave(userId) {
    const saveState = await getJson("/api/game/save", userId);
    if (!Number.isSafeInteger(saveState?.revision) || saveState.revision < 0 ||
        !Object.hasOwn(saveState, "save") || (saveState.save !== null &&
        (typeof saveState.save !== "object" || Array.isArray(saveState.save)))) {
      throw new GatewayError("service");
    }
    return saveState;
  }

  async function connect() {
    show("checking", "Đang kiểm tra phiên đăng nhập…");
    try {
      const session = await getSession();
      show("checking", "Đang tải bản lưu trực tuyến…");
      const saveState = await getSave(session.userId);
      show("ready", saveState.save === null
        ? "Tài khoản chưa có bản lưu trực tuyến."
        : "Đã tải bản lưu trực tuyến.");
      window.dispatchEvent(new CustomEvent("pv-game-ready", { detail: { revision: saveState.revision } }));
    } catch (error) {
      if (error?.code === "maintenance") {
        show("error", "Máy chủ đang bảo trì. Vui lòng quay lại khi bảo trì hoàn tất.");
      } else if (error?.code === "sign-in") {
        show("sign-in", "Đăng nhập để mở bản lưu trực tuyến.");
      } else if (error?.code === "denied") {
        show("denied", "Tài khoản này chưa có quyền vào game.");
      } else if (error?.code === "account_changed") {
        show("error", "Phiên đăng nhập đã đổi. Hãy kiểm tra lại.");
      } else {
        show("error", "Không kết nối được với bản lưu trực tuyến.");
      }
    }
  }

  function check() {
    if (pending) return pending;
    pending = connect().finally(() => { pending = null; });
    return pending;
  }

  signIn.href = signInUrl;
  signOut.href = signOutUrl;
  retry.addEventListener("click", check);
  enter.addEventListener("click", event => {
    if (state !== "ready") event.preventDefault();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) check();
  });

  window.pvGateway = Object.freeze({ check, get state() { return state; } });
  check();
})();
