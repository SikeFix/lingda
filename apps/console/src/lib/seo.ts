import { useEffect } from "react";

const BASE_URL = "https://kf.keorigin.com";

function upsertMeta(attr: "name" | "property", key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

export function usePageSeo(opts: { title: string; description: string; canonicalPath: string; noindex?: boolean }) {
  useEffect(() => {
    const url = `${BASE_URL}${opts.canonicalPath === "/" ? "/" : opts.canonicalPath}`;
    document.title = opts.title;
    upsertMeta("name", "description", opts.description);
    upsertMeta("name", "robots", opts.noindex ? "noindex, nofollow" : "index, follow, max-image-preview:large, max-snippet:-1");
    upsertMeta("property", "og:title", opts.title);
    upsertMeta("property", "og:description", opts.description);
    upsertMeta("property", "og:url", url);
    upsertMeta("name", "twitter:title", opts.title);
    upsertMeta("name", "twitter:description", opts.description);

    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.appendChild(canonical);
    }
    canonical.href = url;
  }, [opts.title, opts.description, opts.canonicalPath, opts.noindex]);
}
