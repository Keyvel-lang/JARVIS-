/* JARVIS Service Worker Silent Bridge — Zero Mic Notification + Instant Window Activation + Redirect & Splash Guard v19 */

var JARVIS_NAV_CACHE = "jarvis-nav-shell-v19";

function isProxyStartupSplash(htmlText) {
  if (!htmlText || typeof htmlText !== "string") return false;
  return (
    htmlText.indexOf("Please wait while your application starts") !== -1 ||
    htmlText.indexOf("issue during the build process") !== -1
  );
}

function isProxyErrorPage(htmlText) {
  if (!htmlText || typeof htmlText !== "string") return false;
  return (
    htmlText.indexOf("Error: Page not found") !== -1 ||
    htmlText.indexOf("The requested URL was not found") !== -1
  );
}

function isCacheableProductionShell(htmlText) {
  if (!htmlText || typeof htmlText !== "string") return false;
  if (isProxyStartupSplash(htmlText) || isProxyErrorPage(htmlText)) {
    return false;
  }
  var hasRoot =
    htmlText.indexOf('id="root"') !== -1 ||
    htmlText.indexOf("id='root'") !== -1;
  return (
    hasRoot &&
    htmlText.indexOf("/src/main.tsx") === -1 &&
    htmlText.indexOf("/@vite/client") === -1
  );
}

function cloneHtmlResponse(htmlText, sourceResponse) {
  var headers = new Headers();
  if (sourceResponse && sourceResponse.headers) {
    sourceResponse.headers.forEach(function (val, key) {
      if (key.toLowerCase() !== "content-length") {
        headers.set(key, val);
      }
    });
  }
  if (!headers.get("Content-Type")) {
    headers.set("Content-Type", "text/html; charset=utf-8");
  }
  return new Response(htmlText, {
    status: (sourceResponse && sourceResponse.status) || 200,
    statusText: (sourceResponse && sourceResponse.statusText) || "OK",
    headers: headers,
  });
}

function closeAllRegistrationNotifications() {
  if (!self.registration || typeof self.registration.getNotifications !== "function") {
    return Promise.resolve();
  }
  return self.registration
    .getNotifications()
    .then(function (list) {
      for (var i = 0; i < list.length; i++) {
        try {
          list[i].close();
        } catch (_e) {
          // Ignore
        }
      }
    })
    .catch(function () {});
}

function cleanupPoisonedOrLegacyCaches() {
  if (typeof caches === "undefined") return Promise.resolve();
  return caches
    .keys()
    .then(function (keys) {
      var tasks = [];
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        if (
          (key.indexOf("jarvis-nav-shell-") === 0 && key !== JARVIS_NAV_CACHE) ||
          (key.indexOf("jarvis-app-shell-") === 0)
        ) {
          tasks.push(caches.delete(key));
        }
      }
      tasks.push(
        caches
          .open(JARVIS_NAV_CACHE)
          .then(function (cache) {
            return cache.match("/", { ignoreSearch: true }).then(function (res) {
              if (!res) return null;
              return res
                .clone()
                .text()
                .then(function (txt) {
                  if (!isCacheableProductionShell(txt)) {
                    return cache.delete("/");
                  }
                  return null;
                })
                .catch(function () {
                  return cache.delete("/");
                });
            });
          })
          .catch(function () {})
      );
      return Promise.all(tasks);
    })
    .catch(function () {});
}

function prewarmRootAppShell() {
  return fetch("/", { credentials: "include", cache: "no-store" })
    .then(function (res) {
      if (!res || !res.ok || res.status >= 400 || res.redirected) return null;
      var ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct && ct.indexOf("text/html") === -1) return null;
      return res.text().then(function (htmlText) {
        if (!isCacheableProductionShell(htmlText)) return null;
        return caches.open(JARVIS_NAV_CACHE).then(function (cache) {
          return cache.put("/", cloneHtmlResponse(htmlText, res));
        });
      });
    })
    .catch(function () {});
}

// Strict Zero-Notification Guarantee: block any accidental SW notification banner while active
try {
  if (self.registration && typeof self.registration.showNotification === "function") {
    self.registration.showNotification = function () {
      return closeAllRegistrationNotifications();
    };
  }
} catch (_e) {
  // Ignore read-only prototype environments
}

function focusOrOpenJarvisWindow(targetPath) {
  var safePath = targetPath || "/?wake=1";
  return closeAllRegistrationNotifications().then(function () {
    return self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(function (clientList) {
        var matchedClient = null;
        for (var i = 0; i < clientList.length; i++) {
          var c = clientList[i];
          if (c && c.url && c.url.indexOf(self.location.origin) === 0) {
            matchedClient = c;
            if (c.focused) break;
          }
        }

        if (matchedClient) {
          try {
            matchedClient.postMessage({
              type: "JARVIS_SW_WAKE_ACTIVATED",
              at: Date.now(),
            });
          } catch (_err) {
            // Ignore postMessage error
          }
          if ("focus" in matchedClient && typeof matchedClient.focus === "function") {
            return matchedClient.focus().catch(function () {
              return matchedClient;
            });
          }
          return matchedClient;
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(safePath).catch(function () {
            return null;
          });
        }
        return null;
      })
      .catch(function () {});
  });
}

self.addEventListener("install", function (event) {
  self.skipWaiting();
  if (event && typeof event.waitUntil === "function") {
    event.waitUntil(prewarmRootAppShell());
  }
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      closeAllRegistrationNotifications(),
      cleanupPoisonedOrLegacyCaches(),
    ]).then(function () {
      return prewarmRootAppShell();
    })
  );
});

function verifyCachedHtmlResponse(res) {
  if (!res) return Promise.resolve(null);
  return res
    .clone()
    .text()
    .then(function (htmlText) {
      if (isCacheableProductionShell(htmlText)) {
        return res;
      }
      return null;
    })
    .catch(function () {
      return null;
    });
}

function matchCachedAppShell() {
  return caches
    .open(JARVIS_NAV_CACHE)
    .then(function (cache) {
      return cache.match("/", { ignoreSearch: true });
    })
    .then(verifyCachedHtmlResponse)
    .then(function (verifiedNav) {
      if (verifiedNav) return verifiedNav;
      return caches
        .match("/index.html", { ignoreSearch: true })
        .then(verifyCachedHtmlResponse);
    })
    .catch(function () {
      return null;
    });
}

function buildReconnectFallbackResponse() {
  var html =
    '<!doctype html><html lang="es"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="theme-color" content="#0f766e"/><title>JARVIS — Conectando…</title><style>body{font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#fafafa;color:#18181b;padding:24px;text-align:center}.card{max-width:360px;width:100%;background:#fff;border:1px solid #e4e4e7;border-radius:16px;padding:24px;box-shadow:0 4px 24px rgba(0,0,0,.06)}.spinner{width:32px;height:32px;border:3px solid #e4e4e7;border-top-color:#0f766e;border-radius:50%;margin:0 auto 16px;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}h2{margin:0 0 8px;font-size:18px;font-weight:600}p{margin:0;font-size:14px;color:#52525b;line-height:1.5}button{margin-top:16px;background:#0f766e;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-weight:600;cursor:pointer;font-size:14px;width:100%}</style></head><body><div class="card"><div class="spinner"></div><h2>Iniciando JARVIS…</h2><p>Conectando con el servidor. La aplicación se abrirá automáticamente en unos segundos.</p><button onclick="location.replace(location.href)">Reintentar ahora</button></div><script>var busy=false;function checkReady(){if(busy)return;busy=true;fetch("/healthz",{cache:"no-store",credentials:"include"}).then(function(r){if(r.redirected||r.type==="opaqueredirect"){location.replace(location.href);return null;}if(!r.ok)throw new Error("not ready");return r.json();}).then(function(d){if(d&&d.ok){location.replace(location.href);}else{busy=false;}}).catch(function(){busy=false;});}setInterval(checkReady,1500);setTimeout(checkReady,400);</script></body></html>';
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

// Resilient navigation handler:
// 1. NEVER intercept proxy auth/cookie/internal paths (/__, /_, /api, /manifest, /healthz)
// 2. ALWAYS pass through 3xx opaqueredirect responses untouched so Cloud Run / AI Studio auth completes!
// 3. NEVER cache AI Studio startup splash screens or 404/5xx error pages.
self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (!req || req.method !== "GET" || req.mode !== "navigate") {
    return;
  }

  var url;
  try {
    url = new URL(req.url);
  } catch (_err) {
    return;
  }

  if (
    url.origin !== self.location.origin ||
    url.pathname.indexOf("/__") === 0 ||
    url.pathname.indexOf("/_") === 0 ||
    url.pathname.indexOf("/api/") === 0 ||
    url.pathname.indexOf("/manifest") === 0 ||
    url.pathname === "/healthz" ||
    url.pathname === "/_ah/health"
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then(function (networkRes) {
        if (!networkRes) {
          return matchCachedAppShell().then(function (cached) {
            return cached || buildReconnectFallbackResponse();
          });
        }

        // CRITICAL: Navigation requests use redirect:'manual' and return type:'opaqueredirect' (status 0)
        // on Cloud Run / AI Studio cookie checks & OAuth redirects. Return immediately so browser follows it!
        if (
          networkRes.type === "opaqueredirect" ||
          (networkRes.status >= 300 && networkRes.status < 400)
        ) {
          return networkRes;
        }

        if (networkRes.ok && networkRes.status < 400) {
          var contentType = (networkRes.headers.get("content-type") || "").toLowerCase();
          if (!contentType || contentType.indexOf("text/html") !== -1) {
            return networkRes
              .text()
              .then(function (htmlText) {
                if (isProxyStartupSplash(htmlText) || isProxyErrorPage(htmlText)) {
                  // Proxy returned startup splash or 404 HTML — NEVER cache it!
                  return matchCachedAppShell().then(function (cached) {
                    return cached || buildReconnectFallbackResponse();
                  });
                }

                if (isCacheableProductionShell(htmlText)) {
                  var toCache = cloneHtmlResponse(htmlText, networkRes);
                  caches
                    .open(JARVIS_NAV_CACHE)
                    .then(function (cache) {
                      return cache.put("/", toCache);
                    })
                    .catch(function () {});
                }

                return cloneHtmlResponse(htmlText, networkRes);
              })
              .catch(function () {
                return matchCachedAppShell().then(function (cached) {
                  return cached || buildReconnectFallbackResponse();
                });
              });
          }
          return networkRes;
        }

        // Server/proxy returned 404/502/503 (e.g., cold start or transient unavailable)
        return matchCachedAppShell()
          .then(function (cached) {
            return cached || buildReconnectFallbackResponse();
          })
          .catch(function () {
            return buildReconnectFallbackResponse();
          });
      })
      .catch(function () {
        return matchCachedAppShell()
          .then(function (fallbackRes) {
            return fallbackRes || buildReconnectFallbackResponse();
          })
          .catch(function () {
            return buildReconnectFallbackResponse();
          });
      })
  );
});

self.addEventListener("message", function (event) {
  var data = (event && event.data) || {};
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data.type === "JARVIS_PURGE_NOTIFICATIONS") {
    event.waitUntil(closeAllRegistrationNotifications());
    return;
  }
  if (data.type === "JARVIS_ACTIVATE_WINDOW") {
    event.waitUntil(focusOrOpenJarvisWindow(data.url || "/?wake=1"));
  }
});

self.addEventListener("notificationclick", function (event) {
  if (event.notification) {
    event.notification.close();
  }
  event.waitUntil(focusOrOpenJarvisWindow("/?wake=1"));
});
