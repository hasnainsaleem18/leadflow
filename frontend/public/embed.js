/* LeadFlow embed loader.
 *
 *   <script src="https://YOUR-APP/embed.js" data-leadflow-form="lf_..." async></script>
 *
 * Adds an iframe of the hosted capture form after this script tag and keeps its height in step with
 * the form. It talks only to the address it was loaded from, reads no cookies or storage and
 * sends nothing anywhere. Plain ES5 so it runs on any page. */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script) return; // loaded with async/defer on some very old browsers; use the iframe snippet

  var key = script.getAttribute("data-leadflow-form") || "";
  if (!/^lf_[0-9a-f]{32}$/.test(key)) {
    if (window.console) console.warn("LeadFlow: data-leadflow-form must be a form's public key.");
    return;
  }

  var origin;
  try {
    origin = new URL(script.src).origin;
  } catch (e) {
    return;
  }
  if (origin.indexOf("http") !== 0) return;

  var frame = document.createElement("iframe");
  frame.src = origin + "/f/" + key;
  frame.title = script.getAttribute("data-title") || "Contact form";
  frame.setAttribute("loading", "lazy");
  frame.setAttribute("referrerpolicy", "no-referrer");
  // The form needs scripts, its own origin (to call the API) and forms; nothing else.
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  frame.style.cssText = "border:0;width:100%;height:640px;max-width:100%;";
  script.parentNode.insertBefore(frame, script.nextSibling);

  window.addEventListener("message", function (event) {
    // Only the frame we made, and only when it really came from the form's own address.
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    var data = event.data;
    if (!data || data.type !== "leadflow:height") return;
    var height = data.height;
    if (typeof height !== "number" || !isFinite(height)) return;
    frame.style.height = Math.min(Math.max(Math.ceil(height), 200), 4000) + "px";
  });
})();
