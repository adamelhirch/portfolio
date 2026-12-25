(function () {
  var LABELS = {
    en: { open: "Open menu", close: "Close menu" },
    fr: { open: "Ouvrir le menu", close: "Fermer le menu" },
    es: { open: "Abrir menú", close: "Cerrar menú" }
  };

  function getLang() {
    var lang = (document.documentElement.getAttribute("lang") || "en").toLowerCase();
    if (lang.indexOf("fr") === 0) return "fr";
    if (lang.indexOf("es") === 0) return "es";
    return "en";
  }

  function getLabels(button) {
    var lang = getLang();
    var fallback = LABELS[lang] || LABELS.en;
    return {
      open: (button && button.getAttribute("data-label-open")) || fallback.open,
      close: (button && button.getAttribute("data-label-close")) || fallback.close
    };
  }

  function isElementVisible(el) {
    if (!el) return false;
    var style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  }

  function initNavA11y() {
    var skipLink = document.querySelector(".skip-link");
    if (skipLink) {
      skipLink.addEventListener("click", function (event) {
        var href = skipLink.getAttribute("href");
        if (href && href.charAt(0) === "#") {
          var target = document.getElementById(href.slice(1));
          if (target) {
            event.preventDefault();
            target.focus();
            if (typeof target.scrollIntoView === "function") {
              target.scrollIntoView({ behavior: "auto", block: "start" });
            }
          }
        }
      });
    }

    var button = document.querySelector(".menu-button");
    var nav = document.getElementById("site-nav-menu") || document.querySelector(".nav-menu");
    if (!button || !nav) return;

    var usesWebflowIx = button.hasAttribute("data-w-id");
    var isOpen = button.getAttribute("aria-expanded") === "true";

    function syncAria() {
      var labels = getLabels(button);
      button.setAttribute("aria-expanded", isOpen ? "true" : "false");
      button.setAttribute("aria-label", isOpen ? labels.close : labels.open);
    }

    function focusFirstNavLink() {
      var links = nav.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
      for (var i = 0; i < links.length; i++) {
        if (isElementVisible(links[i])) {
          links[i].focus();
          return;
        }
      }
    }

    function setOpenState(nextOpen, options) {
      options = options || {};
      isOpen = !!nextOpen;

      if (!usesWebflowIx) {
        nav.classList.toggle("is-open", isOpen);
        button.classList.toggle("w--open", isOpen);
      }

      syncAria();

      if (isOpen) {
        if (options.focusNav !== false) {
          window.setTimeout(focusFirstNavLink, 60);
        }
      } else if (options.restoreFocus) {
        button.focus();
      }
    }

    function closeMenu(restoreFocus) {
      if (!isOpen) return;
      if (usesWebflowIx) {
        // Trigger Webflow IX2 toggle click so its animation state stays in sync.
        button.click();
        if (restoreFocus) {
          window.setTimeout(function () {
            button.focus();
          }, 20);
        }
      } else {
        setOpenState(false, { restoreFocus: restoreFocus });
      }
    }

    button.addEventListener("click", function () {
      var nextOpen = !isOpen;
      setOpenState(nextOpen, { focusNav: true });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" || event.key === "Esc") {
        if (isOpen) {
          event.preventDefault();
          closeMenu(true);
        }
      }
    });

    // Close mobile menu when a nav link is activated
    nav.addEventListener("click", function (event) {
      if (!isOpen) return;
      var target = event.target && event.target.closest ? event.target.closest("a[href]") : null;
      if (target) {
        closeMenu(false);
      }
    });

    // Keep state consistent if viewport resizes from mobile to desktop
    window.addEventListener("resize", function () {
      if (window.innerWidth > 991 && isOpen) {
        isOpen = false;
        nav.classList.remove("is-open");
        button.classList.remove("w--open");
        syncAria();
      }
    });

    syncAria();

    window.NavA11y = {
      syncLabels: syncAria,
      close: function () {
        closeMenu(false);
      }
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initNavA11y);
  } else {
    initNavA11y();
  }
})();
