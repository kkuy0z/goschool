(function () {
  const CSRF_COOKIE_NAME = "goschool_csrf";

  function getCookie(name) {
    const match = document.cookie
      .split("; ")
      .find((row) => row.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.split("=")[1]) : "";
  }

  const nativeFetch = window.fetch.bind(window);

  window.fetch = function (input, init = {}) {
    const method = (
      init.method ||
      (typeof input === "object" && input?.method) ||
      "GET"
    ).toUpperCase();

    const headers = new Headers(
      init.headers || (typeof input === "object" && input?.headers) || undefined
    );

    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      const token = getCookie(CSRF_COOKIE_NAME);
      if (token && !headers.has("X-CSRF-Token")) {
        headers.set("X-CSRF-Token", token);
      }
    }

    return nativeFetch(input, {
      ...init,
      headers,
      credentials: init.credentials || "same-origin",
    });
  };
})();