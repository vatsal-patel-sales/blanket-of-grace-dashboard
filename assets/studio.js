// Make videos panel: builds a pre-filled request in the private studio repo. No keys, no network calls.
(function () {
  var form = document.getElementById("studio-form");
  if (!form) return;
  var REPO = "https://github.com/vatsal-patel-sales/blanket-of-grace-studio/issues/new";
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var topic = document.getElementById("studio-topic").value.trim();
    if (!topic) return;
    var q = new URLSearchParams({
      template: "make-videos.yml",
      title: "Make videos: " + topic,
      topic: topic,
      count: document.getElementById("studio-count").value,
      notes: document.getElementById("studio-notes").value.trim()
    });
    window.open(REPO + "?" + q.toString(), "_blank", "noopener");
  });
})();
