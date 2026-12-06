(function () {
  try {
    if (/^\/(api|admin|portal)(\/|$)/.test(location.pathname)) return;
    if (navigator.doNotTrack === "1" || window.doNotTrack === "1") return;

    var key = "kin8ix-visit";
    var session = "";
    try {
      session = sessionStorage.getItem(key) || "";
      if (!session) {
        session =
          (window.crypto && crypto.randomUUID && crypto.randomUUID()) ||
          Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
        sessionStorage.setItem(key, session);
      }
    } catch (e) {}

    var payload = JSON.stringify({
      path: location.pathname,
      referrer: document.referrer || "",
      session: session,
    });

    if (navigator.sendBeacon && navigator.sendBeacon("/api/portal/track", payload)) return;
    fetch("/api/portal/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(function () {});
  } catch (e) {}
})();
