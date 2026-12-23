// The HTML video controls are the fallback if scripting is unavailable.
const ja = document.documentElement.lang === "ja";
const say = (j, e) => (ja ? j : e);
const clock = (n) => Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");

function attach(video) {
  const player = document.createElement("div");
  player.className = "video-player";
  video.replaceWith(player);
  player.append(video);
  const bar = document.createElement("div");
  bar.className = "transport";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", say("動画の操作", "Video controls"));
  const restartLabel = say("最初に戻る", "Back to start");
  bar.innerHTML = `
    <div class="timing">
      <span class="elapsed"></span>
      <input type="range" min="0" value="0" step="0.1" aria-label="${say("再生位置", "Playback position")}">
      <span class="length"></span>
    </div>
    <div class="commands">
      <button type="button" class="restart" aria-label="${restartLabel}" title="${restartLabel}">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 2h2v12H2zM14 2v12L5 8z"/></svg>
        <span>${restartLabel}</span>
      </button>
      <button type="button" data-skip="-5" aria-label="${say("5秒戻る", "Back 5s")}">↶ ${say("5秒<span>戻る</span>", "<span>Back </span>5s")}</button>
      <button type="button" class="toggle"></button>
      <button type="button" data-skip="5" aria-label="${say("5秒進む", "Ahead 5s")}">${say("5秒<span>進む</span>", "<span>Ahead </span>5s")} ↷</button>
      <button type="button" class="wide" aria-label="${say("全画面表示", "Fullscreen")}" title="${say("全画面表示", "Fullscreen")}">⛶</button>
    </div>`;
  video.insertAdjacentElement("afterend", bar);
  const range = bar.querySelector("input");
  const toggle = bar.querySelector(".toggle");
  const restart = bar.querySelector(".restart");
  const position = bar.querySelector(".elapsed");
  const length = bar.querySelector(".length");
  const chapters = video.id === "movie" ? [...document.querySelectorAll("[data-time]")] : [];
  let started = false;
  function update() {
    const ready = Number.isFinite(video.duration);
    const now = video.currentTime || 0;
    range.disabled = !ready;
    restart.disabled = !ready || now === 0;
    bar.querySelectorAll("[data-skip]").forEach((b) => {
      b.disabled = !ready || (Number(b.dataset.skip) < 0 ? now === 0 : video.ended);
    });
    if (ready) {
      range.max = video.duration;
      range.value = now;
      range.setAttribute("aria-valuetext", clock(now) + " / " + clock(video.duration));
    }
    position.textContent = clock(video.ended ? Math.round(now) : now);
    length.textContent = ready ? clock(Math.round(video.duration)) : "–:––";
    toggle.textContent = video.paused
      ? video.ended
        ? say("もう一度", "Replay")
        : say("▶ 再生", "▶ Play")
      : say("Ⅱ 一時停止", "Ⅱ Pause");
    const active = chapters.filter((b) => Number(b.dataset.time) <= now + 0.001).pop();
    for (const c of chapters) {
      if (c === active) c.setAttribute("aria-current", "true");
      else c.removeAttribute("aria-current");
    }
  }
  const play = () => video.play().catch(() => video.focus({ preventScroll: true }));
  const seek = (target) => {
    started = true;
    video.currentTime = Math.max(0, Math.min(video.duration || target, target));
    update();
  };
  for (const name of [
    "loadedmetadata",
    "durationchange",
    "timeupdate",
    "seeked",
    "pause",
    "ended",
  ]) {
    video.addEventListener(name, update);
  }
  video.addEventListener("play", () => {
    started = true;
    document.querySelectorAll("video").forEach((other) => {
      if (other !== video) other.pause();
    });
    update();
  });
  const togglePlayback = () => (video.paused ? play() : video.pause());
  toggle.addEventListener("click", togglePlayback);
  video.addEventListener("click", togglePlayback);
  const wide = bar.querySelector(".wide");
  wide.hidden = !document.fullscreenEnabled && !video.webkitEnterFullscreen;
  wide.addEventListener("click", () => {
    if (document.fullscreenElement === player) document.exitFullscreen();
    else if (document.fullscreenEnabled)
      player.requestFullscreen().catch(() => {
        video.controls = true;
      });
    else video.webkitEnterFullscreen();
  });
  document.addEventListener("fullscreenchange", () => {
    const full = document.fullscreenElement === player;
    wide.title = full ? say("全画面を閉じる", "Exit fullscreen") : say("全画面表示", "Fullscreen");
    wide.setAttribute("aria-label", wide.title);
  });
  video.tabIndex = 0;
  video.controls = false;
  restart.addEventListener("click", () => seek(0));
  bar.querySelectorAll("[data-skip]").forEach((b) => {
    b.addEventListener("click", () => seek(video.currentTime + Number(b.dataset.skip)));
  });
  range.addEventListener("input", () => seek(Number(range.value)));
  for (const c of chapters) {
    c.addEventListener("click", () => {
      const start = !started && video.currentTime === 0;
      seek(Number(c.dataset.time));
      if (video.getBoundingClientRect().top < 0) video.scrollIntoView({ block: "start" });
      if (start) play();
    });
  }
  video.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      togglePlayback();
      return;
    }
    if (
      !["ArrowLeft", "ArrowRight"].includes(e.key) ||
      e.altKey ||
      !Number.isFinite(video.duration)
    )
      return;
    e.preventDefault();
    seek(video.currentTime + (e.key === "ArrowLeft" ? -5 : 5));
  });
  // Only start a film when the reader opens it. A blocked attempt leaves Play available.
  const startPreview = () => {
    if (started || !video.paused || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    video.muted = true;
    video.play().catch(update);
  };
  const disclosure = video.closest("details");
  if (disclosure) {
    disclosure.addEventListener("toggle", () => {
      if (!disclosure.open) video.pause();
      else startPreview();
    });
    // The README links directly to the video inside the collapsed examples.
    const showLinkedVideo = () => {
      if (location.hash === "#" + video.id) disclosure.open = true;
    };
    showLinkedVideo();
    window.addEventListener("hashchange", showLinkedVideo);
  }
  if (video.id === "movie") {
    document.getElementById("watch")?.addEventListener("click", play);
    if (["", "#top", "#main", "#film", "#movie"].includes(location.hash)) startPreview();
  }
  update();
}
document.querySelectorAll("video").forEach(attach);
