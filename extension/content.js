// Walaa content script: turns what the user does on a page into steps.
// It sends every step to the background worker, which keeps it only while
// a session is running AND this site is in the allowed list.

(() => {
  // Injected by the manifest on new pages, and again by "Start watching" into
  // tabs that were already open: listen only once per page.
  if (window.__walaaRecorder) return;
  window.__walaaRecorder = true;

  const MAX_TEXT = 80;

  const clean = (s) => (s || "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
  const cssEscape = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));
  const quote = (s) => JSON.stringify(s);

  // Ids like "input-4821" or ":r1a:" change on every page load, so skip them.
  const looksStable = (id) => /^[A-Za-z][\w-]*$/.test(id) && !/\d{3,}/.test(id) && id.length < 40;

  function roleOf(el) {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const t = (el.type || "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(t)) return "button";
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      return "textbox";
    }
    return null;
  }

  function labelOf(el) {
    const aria = el.getAttribute("aria-label");
    if (aria) return clean(aria);
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const txt = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText || "")
        .join(" ");
      if (clean(txt)) return clean(txt);
    }
    if (el.id) {
      const lab = document.querySelector(`label[for="${cssEscape(el.id)}"]`);
      if (lab) return clean(lab.innerText);
    }
    const wrap = el.closest("label");
    if (wrap) {
      // Only the label's own words, not the text of the control inside it.
      const own = [...wrap.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent)
        .join(" ");
      if (clean(own)) return clean(own);
    }
    if (el.placeholder) return clean(el.placeholder);
    if (el.title) return clean(el.title);
    if (["button", "link"].includes(roleOf(el))) return clean(el.innerText || el.value);
    return "";
  }

  function cssPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && parts.length < 6) {
      let part = node.tagName.toLowerCase();
      if (node.id && looksStable(node.id)) {
        parts.unshift(`#${cssEscape(node.id)}`);
        break;
      }
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(" > ");
  }

  // Several ways to find the same element again, best first.
  // They are Playwright selectors, so the replayer can try them in order.
  function selectorsFor(el) {
    const out = [];
    const tag = el.tagName.toLowerCase();
    for (const attr of ["data-testid", "data-test", "data-qa"]) {
      const v = el.getAttribute(attr);
      if (v) out.push(`[${attr}=${quote(v)}]`);
    }
    if (el.id && looksStable(el.id)) out.push(`#${cssEscape(el.id)}`);
    const name = el.getAttribute("name");
    if (name) out.push(`${tag}[name=${quote(name)}]`);
    const role = roleOf(el);
    const label = labelOf(el);
    if (role && label) out.push(`role=${role}[name=${quote(label)}]`);
    const aria = el.getAttribute("aria-label");
    if (aria) out.push(`[aria-label=${quote(aria)}]`);
    if (el.placeholder) out.push(`${tag}[placeholder=${quote(el.placeholder)}]`);
    if ((role === "button" || role === "link") && clean(el.innerText)) out.push(`text=${quote(clean(el.innerText))}`);
    out.push(`css=${cssPath(el)}`);
    return [...new Set(out)];
  }

  function describe(el) {
    return {
      tag: el.tagName.toLowerCase(),
      role: roleOf(el),
      label: labelOf(el),
      selectors: selectorsFor(el),
    };
  }

  const shown = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

  // The path from a list item down to the element clicked inside it, by tag names
  // (and steady ids like #video-title), so the same spot can be found in another item.
  function innerPath(item, el) {
    const parts = [];
    for (let node = el; node && node !== item; node = node.parentElement) {
      parts.unshift(node.tagName.toLowerCase() + (node.id && looksStable(node.id) ? `#${cssEscape(node.id)}` : ""));
    }
    return parts.join(" > ");
  }

  // A click on one item of a list (search results, products, videos): which item it
  // was, counting only items on screen, so the skill can open "result #1" next time,
  // whatever that result is then. Null when the element isn't in a list of 3 or more.
  function listOf(el) {
    let node = el;
    for (let depth = 0; node && node.parentElement && node !== document.body && depth < 10; depth++) {
      const parent = node.parentElement;
      const same = [...parent.children].filter((c) => c.tagName === node.tagName && shown(c));
      if (same.length >= 3) {
        const items = `${cssPath(parent)} > ${node.tagName.toLowerCase()}`;
        const inner = node === el ? "" : innerPath(node, el);
        let all;
        try {
          all = [...document.querySelectorAll(items)].filter(shown);
        } catch (_) {
          return null;
        }
        const index = all.indexOf(node);
        if (index < 0 || all.length < 3) return null;
        return { items: `css=${items}`, inner: inner ? `css=${inner}` : "", index: index + 1, size: all.length };
      }
      node = parent;
    }
    return null;
  }

  // Never kept: passwords, card numbers and codes (one-time codes, CVC, PIN).
  const CODE_WORDS = /otp|one.?time|verif|2fa|mfa|totp|cvc|cvv|csc|security.?code|\bpin\b|card.?num|cc.?num|iban/i;
  const isSecret = (el) => {
    const type = (el.type || "").toLowerCase();
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (type === "password" || ac.startsWith("cc-") || ac.includes("one-time-code")) return true;
    const names = [el.name, el.id, el.getAttribute("aria-label"), el.placeholder, labelOf(el)].join(" ");
    return CODE_WORDS.test(names);
  };
  // A card number typed into any box: 13 to 19 digits that pass the Luhn check.
  const looksLikeCard = (value) => {
    const digits = String(value || "").replace(/[\s-]/g, "");
    if (!/^\d{13,19}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
      sum += d;
    }
    return sum % 10 === 0;
  };

  // A short outline around the field Walaa just learned, so you see what it understood.
  // It sits on top of the page and never changes the page itself.
  function outline(el) {
    if (!(el instanceof Element) || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    const box = document.createElement("div");
    box.setAttribute("aria-hidden", "true");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    Object.assign(box.style, {
      position: "fixed",
      left: `${r.left - 4}px`,
      top: `${r.top - 4}px`,
      width: `${r.width + 8}px`,
      height: `${r.height + 8}px`,
      border: "3px solid #8F8FF7",
      borderRadius: "8px",
      boxShadow: "0 0 0 3px rgba(143,143,247,.25)",
      pointerEvents: "none",
      zIndex: "2147483647",
      transition: still ? "none" : "opacity .4s",
    });
    document.documentElement.appendChild(box);
    setTimeout(() => (box.style.opacity = "0"), 1400);
    setTimeout(() => box.remove(), still ? 1500 : 1900);
  }

  function send(step, el) {
    try {
      chrome.runtime
        .sendMessage({
          kind: "walaa-step",
          step: { ...step, url: location.href, host: location.host, title: document.title, at: Date.now() },
        })
        .then((r) => r?.kept && el && outline(el))
        .catch(() => {}); // the worker is starting again: this one step is lost, not the recording
    } catch (_) {
      // The extension was reloaded; this old page can no longer talk to it.
    }
  }

  const clickable =
    'button, a[href], input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"], [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], summary, label';

  const textLike =
    'input:not([type]), input[type="text"], input[type="email"], input[type="search"], input[type="number"], input[type="tel"], input[type="url"], input[type="password"], input[type="date"], textarea, select, [contenteditable="true"]';

  document.addEventListener(
    "click",
    (e) => {
      if (!(e.target instanceof Element)) return;
      // Clicking into a text box (or its label) is part of typing; the "fill" step covers it.
      if (e.target.matches(textLike)) return;
      const el = e.target.closest(clickable) || e.target;
      if (el.tagName === "LABEL" && el.control && el.control.matches(textLike)) return;
      const target = describe(el);
      const list = listOf(el);
      if (list) target.list = list;
      send({ action: "click", target, text: clean(el.innerText || el.value) }, el);
    },
    true,
  );

  // "Walaa: read this" (right-click while showing a task): the text of that element
  // becomes something the skill brings back each time it runs (a price, a status…).
  let lastRightClick = null;
  document.addEventListener("contextmenu", (e) => {
    if (e.target instanceof Element) lastRightClick = e.target;
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.kind !== "walaa-read-here" || !lastRightClick) return;
    const el = lastRightClick;
    if (el.matches("input, textarea") && isSecret(el)) return; // never a password or card number
    const text = (el.matches("input, textarea, select") ? el.value : el.innerText || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);
    const guess = labelOf(el) || clean(text).slice(0, 30) || "value";
    const name = window.prompt(`Walaa will read this each time the skill runs:\n“${text.slice(0, 120)}”\n\nName it:`, guess);
    if (name === null) return;
    send({ action: "read", target: describe(el), text, name: clean(name) || guess }, el);
  });

  document.addEventListener(
    "change",
    (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      const tag = el.tagName.toLowerCase();
      const type = (el.type || "").toLowerCase();
      if (type === "checkbox" || type === "radio") return; // recorded as clicks
      if (tag === "select") {
        send({ action: "select", target: describe(el), value: el.value, text: clean(el.selectedOptions[0]?.innerText) }, el);
        return;
      }
      if (tag === "input" || tag === "textarea") {
        if (isSecret(el) || looksLikeCard(el.value)) send({ action: "fill", target: describe(el), secret: true }, el);
        else send({ action: "fill", target: describe(el), value: el.value }, el);
      }
    },
    true,
  );

  // Rich editors (Gmail's message body, Google Docs, chat boxes) don't fire
  // "change"; record what they hold when the user leaves them.
  document.addEventListener(
    "focusout",
    (e) => {
      const el = e.target;
      if (el instanceof Element && el.isContentEditable) {
        if (looksLikeCard(el.innerText)) send({ action: "fill", target: describe(el), secret: true, editable: true }, el);
        else send({ action: "fill", target: describe(el), value: el.innerText, editable: true }, el);
      }
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Enter" || e.shiftKey) return;
      const el = e.target;
      if (!(el instanceof Element)) return;
      if (el.matches("input, [contenteditable='true']")) {
        // Make sure the value is saved before the Enter.
        if (el.isContentEditable) {
          if (!looksLikeCard(el.innerText)) send({ action: "fill", target: describe(el), value: el.innerText, editable: true });
        } else if (!isSecret(el) && !looksLikeCard(el.value)) send({ action: "fill", target: describe(el), value: el.value });
        send({ action: "press", key: "Enter", target: describe(el) });
      }
    },
    true,
  );
})();
