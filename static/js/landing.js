const nav = document.getElementById("nav");
const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) {
      e.target.classList.add("in");
      io.unobserve(e.target);
    }
  }
}, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });

document.documentElement.classList.add("js");
document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
