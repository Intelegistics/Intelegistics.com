/* Intelegistics — Insights uploader (/admin/upload). No dependencies.
   Flow: sign in (/api/admin) → signed ticket for one file name → the PDF goes
   straight to the Apps Script receiver, which saves it to the Insights folder. */
(function () {
  "use strict";

  var API = "/api/admin";
  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  var MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  var maxBytes = 20 * 1024 * 1024;

  var $ = function (id) { return document.getElementById(id); };
  var views = { loading: $("loading-view"), signin: $("signin-view"), upload: $("upload-view") };
  var signinForm = $("signin-form");
  var form = $("upload-form");
  var fileInput = $("file-input");
  var dropzone = $("dropzone");
  var month = $("f-month");
  var year = $("f-year");
  var title = $("f-title");
  var uploadButton = $("upload-button");
  var status = $("upload-status");
  var state = { file: null, titleAuto: false, busy: false, recent: [] };

  document.querySelectorAll("[data-year]").forEach(function (el) { el.textContent = new Date().getFullYear(); });

  /* ---------- helpers ---------- */

  function show(name) {
    Object.keys(views).forEach(function (key) { views[key].hidden = key !== name; });
    $("sign-out").hidden = name !== "upload";
  }

  function setStatus(el, text, kind) {
    el.textContent = text || "";
    el.classList.toggle("is-error", kind === "error");
  }

  function sizeLabel(bytes) {
    return bytes < 1048576 ? Math.max(1, Math.round(bytes / 1024)) + " KB" : (bytes / 1048576).toFixed(1) + " MB";
  }

  function monthIndex(text) {
    var key = text.slice(0, 3).toLowerCase();
    for (var i = 0; i < 12; i++) if (MONTHS[i].slice(0, 3).toLowerCase() === key) return i + 1;
    return 0;
  }

  // Same rules as lib/admin-upload.js cleanTitle().
  function cleanTitle(text) {
    return String(text || "").normalize("NFC")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/[\\/:*?"<>|]/g, " ")
      .replace(/\.pdf\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[-–—.\s]+|[-–—.\s]+$/g, "");
  }

  // Reads "December - 2026 - Title", "Dec 1st 2026 - Title", "November 2026 Title" or "2026-11 - Title".
  function parseFileName(name) {
    var base = name.replace(/\.pdf$/i, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
    var m = base.match(new RegExp("^" + MONTH_RE + "\\.?\\s*(?:[-–—]\\s*)?(?:(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*)?(?:[-–—]\\s*)?(20\\d{2})\\b\\s*[-–—:]*\\s*(.*)$", "i"));
    if (m) return { month: monthIndex(m[1]), year: Number(m[3]), title: m[4] };
    m = base.match(/^(20\d{2})[-. ](\d{1,2})(?:[-. ]\d{1,2})?\b\s*[-–—:]*\s*(.*)$/);
    if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { month: Number(m[2]), year: Number(m[1]), title: m[3] };
    return { title: base };
  }

  function displayTitle(fileName) {
    return fileName.replace(/\.pdf$/i, "")
      .replace(new RegExp("^\\s*" + MONTH_RE + "[a-z]*\\s*[-–—]\\s*20\\d{2}\\s*[-–—]\\s*", "i"), "")
      .replace(/_/g, " ");
  }

  async function api(body) {
    var response = await fetch(API, body ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
    } : { credentials: "same-origin", cache: "no-store" });
    var data = await response.json().catch(function () { return {}; });
    data.httpStatus = response.status;
    return data;
  }

  /* ---------- sign in ---------- */

  async function init() {
    var data;
    try { data = await api(); } catch (error) { data = { httpStatus: 0 }; }
    if (data.maxBytes) maxBytes = data.maxBytes;
    $("size-hint").textContent = "PDF only, up to " + Math.round(maxBytes / 1048576) + " MB";
    if (data.authenticated) return openUploader();
    show("signin");
    if (data.httpStatus !== 200) setStatus($("signin-status"), "The sign-in service isn’t reachable. Check your connection and reload.", "error");
    else if (!data.configured) setStatus($("signin-status"), "Uploads aren’t set up yet. Missing in Vercel: " + (data.missing || []).join(", ") + ".", "error");
    $("signin-user").focus();
  }

  signinForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    var note = $("signin-status");
    var user = $("signin-user");
    var pass = $("signin-pass");
    if (!user.value.trim() || !pass.value) {
      setStatus(note, "Enter the username and password.", "error");
      (user.value.trim() ? pass : user).focus();
      return;
    }
    var button = signinForm.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus(note, "Signing in…");
    try {
      var data = await api({ action: "login", username: user.value, password: pass.value });
      if (!data.ok) {
        setStatus(note, data.error || "Sign-in failed. Please try again.", "error");
        pass.select();
        return;
      }
      pass.value = "";
      setStatus(note, "");
      if (data.maxBytes) maxBytes = data.maxBytes;
      openUploader();
    } catch (error) {
      setStatus(note, "The sign-in service isn’t reachable. Check your connection and try again.", "error");
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector(".password-toggle").addEventListener("click", function () {
    var pass = $("signin-pass");
    var showing = pass.type === "text";
    pass.type = showing ? "password" : "text";
    this.textContent = showing ? "Show" : "Hide";
    this.setAttribute("aria-pressed", String(!showing));
  });

  $("sign-out").addEventListener("click", async function () {
    try { await api({ action: "logout" }); } catch (error) { /* cookie expires on its own */ }
    signedOut("You’re signed out.");
  });

  function signedOut(message) {
    show("signin");
    setStatus($("signin-status"), message || "", message && /ended/.test(message) ? "error" : "");
    $("signin-user").focus();
  }

  /* ---------- uploader ---------- */

  function fillSelects() {
    var now = new Date();
    MONTHS.forEach(function (name, i) { month.add(new Option(name, String(i + 1))); });
    for (var y = now.getFullYear() + 1; y >= 2000; y--) year.add(new Option(String(y), String(y)));
    month.value = String(now.getMonth() + 1);
    year.value = String(now.getFullYear());
  }

  function openUploader() {
    show("upload");
    resetForm();
    loadArchive();
  }

  function resetForm() {
    state.file = null;
    state.titleAuto = false;
    fileInput.value = "";
    title.value = "";
    var now = new Date();
    month.value = String(now.getMonth() + 1);
    year.value = String(now.getFullYear());
    $("dropzone-empty").hidden = false;
    $("dropzone-file").hidden = true;
    dropzone.classList.remove("has-file", "is-invalid");
    $("file-error").hidden = true;
    title.removeAttribute("aria-invalid");
    showReplace(false);
    $("done-view").hidden = true;
    form.hidden = false;
    setStatus(status, "");
    updatePreview();
  }

  function showReplace(open) {
    $("replace-prompt").hidden = !open;
    uploadButton.closest(".form-foot").hidden = open;
  }

  function fileError(message) {
    var el = $("file-error");
    el.textContent = message;
    el.hidden = false;
    dropzone.classList.add("is-invalid");
  }

  async function chooseFile(file) {
    if (!file || state.busy) return;
    $("file-error").hidden = true;
    dropzone.classList.remove("is-invalid");
    showReplace(false);
    setStatus(status, "");
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return fileError("That isn’t a PDF. Choose a file ending in .pdf.");
    if (file.size < 5) return fileError("That file is empty.");
    if (file.size > maxBytes) return fileError("That PDF is " + sizeLabel(file.size) + ". The limit is " + Math.round(maxBytes / 1048576) + " MB.");
    try {
      var head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
      if (String.fromCharCode.apply(null, head) !== "%PDF-") return fileError("That file doesn’t look like a PDF. Try exporting it as PDF again.");
    } catch (error) {
      return fileError("That file couldn’t be read. Try choosing it again.");
    }

    state.file = file;
    $("file-name").textContent = file.name;
    $("file-size").textContent = sizeLabel(file.size);
    $("dropzone-empty").hidden = true;
    $("dropzone-file").hidden = false;
    dropzone.classList.add("has-file");

    var parsed = parseFileName(file.name);
    if (parsed.month && parsed.year && year.querySelector('option[value="' + parsed.year + '"]')) {
      month.value = String(parsed.month);
      year.value = String(parsed.year);
    }
    if (!title.value.trim() || state.titleAuto) {
      title.value = cleanTitle(parsed.title);
      state.titleAuto = true;
      title.removeAttribute("aria-invalid");
    }
    updatePreview();
  }

  function currentName() {
    var clean = cleanTitle(title.value);
    if (clean.length < 2) return null;
    return MONTHS[Number(month.value) - 1] + " - " + year.value + " - " + clean + ".pdf";
  }

  function updatePreview() {
    var name = currentName();
    var code = $("name-preview");
    code.textContent = name || MONTHS[Number(month.value) - 1] + " - " + year.value + " - Title.pdf";
    code.classList.toggle("is-placeholder", !name);
    $("site-preview").textContent = name ? "Listed on the Insights page as “" + displayTitle(name) + "” · " + MONTHS[Number(month.value) - 1] + " " + year.value : "";
  }

  fileInput.addEventListener("change", function () { chooseFile(fileInput.files && fileInput.files[0]); });
  ["dragenter", "dragover"].forEach(function (type) {
    dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      if (!state.busy) dropzone.classList.add("is-over");
    });
  });
  ["dragleave", "drop"].forEach(function (type) {
    dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      if (type === "dragleave" && dropzone.contains(event.relatedTarget)) return;
      dropzone.classList.remove("is-over");
    });
  });
  dropzone.addEventListener("drop", function (event) {
    var files = event.dataTransfer && event.dataTransfer.files;
    if (files && files.length > 1) return fileError("Drop one PDF at a time.");
    chooseFile(files && files[0]);
  });
  // A PDF dropped beside the box shouldn't open in the tab and lose the form.
  ["dragover", "drop"].forEach(function (type) {
    window.addEventListener(type, function (event) { if (!dropzone.contains(event.target)) event.preventDefault(); });
  });

  title.addEventListener("input", function () { state.titleAuto = false; title.removeAttribute("aria-invalid"); showReplace(false); updatePreview(); });
  month.addEventListener("change", function () { showReplace(false); updatePreview(); });
  year.addEventListener("change", function () { showReplace(false); updatePreview(); });

  function setBusy(busy) {
    state.busy = busy;
    form.setAttribute("aria-busy", String(busy));
    [fileInput, month, year, title, uploadButton, $("replace-yes"), $("replace-no")].forEach(function (el) { el.disabled = busy; });
    dropzone.classList.toggle("is-disabled", busy);
    $("upload-progress").hidden = !busy;
    $("sign-out").disabled = busy;
  }

  function fail(message) {
    var error = new Error(message);
    error.friendly = true;
    return error;
  }

  async function sendToDrive(ticket, extra, timeoutMs) {
    var body = Object.assign({ payload: ticket.payload, sig: ticket.sig }, extra);
    var response;
    try {
      // A plain-text body keeps this a simple cross-origin request, which Apps Script requires.
      response = await fetch(ticket.uploadUrl, {
        method: "POST",
        body: JSON.stringify(body),
        credentials: "omit",
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error && error.name === "TimeoutError") throw fail("Google Drive took too long to respond. Check your connection and try again.");
      throw fail("Google Drive couldn’t be reached. Check your connection and try again.");
    }
    var data = await response.json().catch(function () { return null; });
    if (!response.ok || !data) throw fail("The upload service didn’t respond correctly. Please try again in a minute.");
    return data;
  }

  function readBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1)); };
      reader.onerror = function () { reject(fail("The PDF couldn’t be read. Try choosing it again.")); };
      reader.readAsDataURL(file);
    });
  }

  async function upload(replace) {
    if (state.busy) return;
    showReplace(false);
    if (!state.file) {
      fileError("Choose a PDF first.");
      fileInput.focus();
      return;
    }
    if (!currentName()) {
      title.setAttribute("aria-invalid", "true");
      setStatus(status, "Enter a title for this PDF.", "error");
      title.focus();
      return;
    }
    setBusy(true);
    setStatus(status, "Preparing the upload…");
    try {
      var ticket = await api({ action: "ticket", month: Number(month.value), year: Number(year.value), title: title.value, size: state.file.size, replace: !!replace });
      if (ticket.httpStatus === 401) { setBusy(false); return signedOut(ticket.error || "Your session has ended. Please sign in again."); }
      if (!ticket.ok) throw fail(ticket.error || "The upload couldn’t be prepared. Please try again.");

      if (!replace) {
        setStatus(status, "Checking the archive…");
        var check = await sendToDrive(ticket, { action: "check" }, 30000);
        if (!check.ok) throw fail(check.error || "The archive couldn’t be checked. Please try again.");
        if (check.exists) return askReplace();
      }

      setStatus(status, "Reading the PDF…");
      var data = await readBase64(state.file);
      setStatus(status, "Uploading to Google Drive… " + (state.file.size > 5242880 ? "Large files can take a minute or two." : "This usually takes a few seconds."));
      var result = await sendToDrive(ticket, { action: "upload", data: data }, 6 * 60 * 1000);
      if (!result.ok && result.code === "exists") return askReplace();
      if (!result.ok) throw fail(result.error || "Google Drive couldn’t save the file. Please try again.");
      done(result, ticket.fileName);
    } catch (error) {
      setStatus(status, error && error.friendly ? error.message : "Something went wrong. Please try again.", "error");
    } finally {
      if (state.busy) setBusy(false);
    }
  }

  function askReplace() {
    setBusy(false);
    setStatus(status, "");
    showReplace(true);
    $("replace-no").focus();
  }

  function done(result, fileName) {
    setBusy(false);
    form.hidden = true;
    var name = result.name || fileName;
    $("done-name").textContent = name;
    $("done-detail").textContent = (result.replaced ? "It replaced the earlier copy, which is now in the Google Drive trash. " : "It’s in the Insights folder. ") + "It will show on the Insights page within about 5 minutes.";
    var drive = $("done-drive");
    drive.href = /^[\w-]{10,}$/.test(result.id || "") ? "https://drive.google.com/file/d/" + result.id + "/view" : "https://drive.google.com/drive/folders/1ONkUw6IOaDPPO5oaEi9CySq5jRMnmeyf";
    $("done-view").hidden = false;
    $("done-view").focus();
    state.recent = state.recent.filter(function (f) { return f.name !== name; });
    state.recent.unshift({ name: name, id: result.id, isNew: true });
    renderArchive();
  }

  form.addEventListener("submit", function (event) { event.preventDefault(); upload(false); });
  $("replace-yes").addEventListener("click", function () { upload(true); });
  $("replace-no").addEventListener("click", function () {
    showReplace(false);
    setStatus(status, "Nothing was uploaded. Change the title, month or year to upload under a different name.");
    title.focus();
  });
  $("upload-another").addEventListener("click", function () { resetForm(); fileInput.focus(); });

  /* ---------- archive panel ---------- */

  var archive = [];
  async function loadArchive() {
    var note = $("mini-archive-status");
    note.textContent = "Loading…";
    try {
      var response = await fetch("/api/insights", { signal: AbortSignal.timeout(15000) });
      var data = await response.json();
      if (!response.ok || !Array.isArray(data.files)) throw new Error("unavailable");
      archive = data.files.filter(function (f) { return f && /^[\w-]{10,}$/.test(f.id) && typeof f.name === "string"; });
    } catch (error) {
      archive = null;
    }
    renderArchive();
  }

  function renderArchive() {
    var list = $("mini-archive");
    var note = $("mini-archive-status");
    var recentNames = state.recent.map(function (f) { return f.name; });
    var items = state.recent.concat((archive || []).filter(function (f) { return recentNames.indexOf(f.name) === -1; })).slice(0, 8);
    list.replaceChildren();
    items.forEach(function (file) {
      var li = document.createElement("li");
      if (file.isNew) li.className = "is-new";
      var link = document.createElement("a");
      link.href = /^[\w-]{10,}$/.test(file.id || "") ? "https://drive.google.com/file/d/" + file.id + "/view" : "https://drive.google.com/drive/folders/1ONkUw6IOaDPPO5oaEi9CySq5jRMnmeyf";
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = file.name.replace(/\.pdf$/i, "");
      var meta = document.createElement("span");
      meta.textContent = file.isNew ? "Just uploaded" : (file.date ? new Date(file.date + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : "No date in name");
      li.append(link, meta);
      list.append(li);
    });
    if (archive === null) note.textContent = "The archive list couldn’t load. Use Open folder to see it in Google Drive.";
    else if (!items.length) note.textContent = "No PDFs in the archive yet.";
    else note.textContent = archive.length > 8 ? "Showing the newest 8 of " + archive.length + "." : "";
  }

  fillSelects();
  updatePreview();
  init();
})();
