// Section names are shared by the two translations.
const switches = document.querySelectorAll("a.language");
function syncLanguageLinks() {
  for (const link of switches) link.hash = location.hash;
}
syncLanguageLinks();
window.addEventListener("hashchange", syncLanguageLinks);

const contents = Array.from(document.querySelectorAll(".contents a"));
if (contents.length) {
  const targets = contents.map((a) => document.getElementById(a.hash.slice(1)));
  let current = -1;
  function updateSection() {
    let next = 0;
    targets.forEach((el, i) => {
      if (el.getBoundingClientRect().top <= 132) next = i;
    });
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2)
      next = targets.length - 1;
    if (current === next) return;
    contents[current]?.removeAttribute("aria-current");
    contents[next].setAttribute("aria-current", "location");
    current = next;
  }
  updateSection();
  window.addEventListener("scroll", updateSection, { passive: true });
  window.addEventListener("resize", updateSection);
}
