/* Reading navigation, live Drive archive and first-party activity reporting. */
(function () {
  "use strict";
  var body = document.body;
  var issue = body.dataset.insightId;
  var article = document.querySelector(".insight-article");
  var status = document.getElementById("archive-status");
  var list = document.getElementById("archive-list");
  var search = document.getElementById("archive-search");
  var currentName = (body.dataset.currentPdf || "").toLowerCase();
  var milestones = {};
  var seenSections = {};
  var files = [];

  function track(action,label,target,origin) {
    if (window.IntelegisticsTracker) window.IntelegisticsTracker.track(action,{label:label || "",target:target || "",issue:issue,origin:origin || ""});
  }

  document.addEventListener("click",function (event) {
    var element = event.target.closest("[data-insight-event]");
    if (!element) return;
    track(element.dataset.insightEvent,element.dataset.insightLabel || element.textContent.trim(),element.href || "",element.dataset.insightOrigin);
  });

  function updateReading() {
    if (!article) return;
    var top = article.getBoundingClientRect().top + window.scrollY;
    var height = article.offsetHeight;
    var progress = Math.max(0,Math.min(1,(window.scrollY + window.innerHeight - top) / height));
    document.querySelector(".insight-progress").style.transform = "scaleX(" + progress + ")";
    [25,50,75,100].forEach(function (mark) {
      if (progress * 100 >= mark && !milestones[mark]) {
        milestones[mark] = true;
        track("reading_progress",mark + "%");
      }
    });
  }
  var scheduled = false;
  window.addEventListener("scroll",function () {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () { updateReading(); scheduled = false; });
  },{passive:true});
  window.addEventListener("resize",updateReading);
  updateReading();

  if ("IntersectionObserver" in window) {
    var sectionObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var id = entry.target.id;
        document.querySelectorAll(".insight-toc a").forEach(function (a) {
          if (a.getAttribute("href") === "#" + id) a.setAttribute("aria-current","location");
          else a.removeAttribute("aria-current");
        });
        if (!seenSections[id]) {
          seenSections[id] = true;
          track("section_view",entry.target.dataset.insightSection || "Previous Insights","#" + id);
        }
      });
    },{rootMargin:"-100px 0px -50% 0px",threshold:0});
    document.querySelectorAll("[data-insight-section],#archive").forEach(function (section) { sectionObserver.observe(section); });
  }

  function sizeLabel(bytes) {
    if (!bytes) return "PDF";
    return "PDF · " + (bytes < 1048576 ? Math.round(bytes/1024) + " KB" : (bytes/1048576).toFixed(1) + " MB");
  }

  function makeLink(text,url,action,name) {
    var a = document.createElement("a");
    a.textContent = text;
    a.href = url;
    a.dataset.insightEvent = action;
    a.dataset.insightLabel = name;
    a.dataset.insightOrigin = "archive";
    return a;
  }

  function render() {
    var query = search.value.trim().toLowerCase();
    var shown = files.filter(function (file) { return file.name.toLowerCase().includes(query); });
    list.replaceChildren();
    shown.forEach(function (file) {
      var item = document.createElement("li");
      item.className = "archive-item";
      var copy = document.createElement("div");
      var title = document.createElement("h3");
      // "December - 2026 - Title.pdf" shows as "Title"; the date is listed underneath.
      var name = file.name.replace(/\.pdf$/i,"").replace(/_/g," ");
      var titled = file.date ? name.replace(/^\s*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*[-–—]\s*20\d{2}\s*[-–—]\s*/i,"") : name;
      if (titled.trim()) name = titled;
      title.textContent = name;
      var meta = document.createElement("p");
      var date = file.date ? new Date(file.date + "T12:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"}) + " · " : "";
      meta.textContent = date + sizeLabel(file.size);
      copy.append(title,meta);
      var actions = document.createElement("div");
      actions.className = "archive-item-actions";
      var view = makeLink("View PDF",file.viewUrl,"pdf_view",file.name);
      view.target = "_blank";
      view.rel = "noopener";
      view.setAttribute("aria-label","View " + name + " PDF in a new tab");
      var download = makeLink("Download PDF",file.downloadUrl,"pdf_download",file.name);
      download.className = "btn btn-ghost btn-sm";
      download.setAttribute("aria-label","Download " + name + " PDF");
      actions.append(view,download);
      item.append(copy,actions);
      list.append(item);
    });
    status.hidden = shown.length > 0;
    status.textContent = files.length ? "No Insights match your search." : "The latest Insight is available above. Previous editions will appear here as the collection grows.";
  }

  async function loadArchive() {
    status.hidden = false;
    status.textContent = "Loading previous Insights…";
    try {
      var response = await fetch("/api/insights",{signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw new Error("Archive unavailable");
      var data = await response.json();
      if (!Array.isArray(data.files)) throw new Error("Invalid archive");
      files = data.files.filter(function (file) {
        // Do not repeat the current issue in the list of previous editions.
        if (!file || typeof file.id !== "string" || !/^[\w-]{10,}$/.test(file.id) || typeof file.name !== "string") return false;
        return file.name.toLowerCase() !== currentName && file.name.toLowerCase() !== issue.toLowerCase() + ".pdf";
      }).map(function (file) {
        // Construct every URL from the validated ID; never trust a remote href.
        return {name:file.name,id:file.id,date:/^\d{4}-\d{2}-\d{2}$/.test(file.date || "") ? file.date : null,size:Number(file.size) || null,viewUrl:"https://drive.google.com/file/d/" + file.id + "/view",downloadUrl:"/api/insight-download?id=" + encodeURIComponent(file.id)};
      });
      search.closest("label").hidden = files.length === 0;
      render();
    } catch (error) {
      status.replaceChildren(document.createTextNode("Previous editions couldn’t load. You can still use Browse the PDF collection."));
      var retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Try again";
      retry.addEventListener("click",loadArchive);
      status.append(retry);
    }
  }
  search.addEventListener("input",render);
  search.addEventListener("change",function () { track("archive_search","Archive search"); });
  // The archive is fetched only when approached; reading the report never waits on Drive.
  if ("IntersectionObserver" in window) {
    var archiveObserver = new IntersectionObserver(function (entries) {
      if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
      archiveObserver.disconnect();
      loadArchive();
    },{rootMargin:"600px"});
    archiveObserver.observe(document.getElementById("archive"));
  } else loadArchive();
})();
