// Albion Web Push Service Worker.
// Intentionally avoids fetch caching so Next.js auth and SSR stay fresh.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {
    title: "Albion",
    body: "You have a house reminder.",
    url: "/",
    tag: undefined,
    icon: "/icons/icon-192.png",
  };

  try {
    const parsed = event.data.json();
    payload = {
      title: typeof parsed.title === "string" && parsed.title ? parsed.title : payload.title,
      body: typeof parsed.body === "string" ? parsed.body : payload.body,
      url: typeof parsed.url === "string" && parsed.url.startsWith("/") ? parsed.url : "/",
      tag: typeof parsed.tag === "string" ? parsed.tag : undefined,
      icon: typeof parsed.icon === "string" && parsed.icon ? parsed.icon : payload.icon,
    };
  } catch {
    payload.body = event.data.text() || payload.body;
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      badge: "/icons/icon-192.png",
      tag: payload.tag,
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath = (event.notification.data && event.notification.data.url) || "/";
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          if ("navigate" in client && client.url !== targetUrl) {
            return client.navigate(targetUrl).then((navigated) => (navigated ? navigated.focus() : client.focus()));
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
