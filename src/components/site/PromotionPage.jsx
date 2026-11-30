import { useEffect } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useSiteData } from "../../context/SiteDataContext";
import { Navbar } from "./Navbar";
import { Footer } from "./Footer";
import { OptimizedImage } from "./OptimizedImage";
import { SectionFallback } from "./SectionFallback";

export function PromotionPage({ path }) {
  const { data, error, loading } = useSiteData();
  const promotion = data?.promotions?.find((item) => item.path === path);
  const isUpdate = path.startsWith("/updates/");
  const home = isUpdate ? "/#offers" : "/#home";

  useEffect(() => {
    if (!promotion || document.querySelector("link[data-server-detail-seo]")) return;
    document.title = `${promotion.title} | Prakash Electronics`;
  }, [promotion]);

  return (
    <div className="App">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 pb-20 pt-28 sm:pt-36">
        <a className="internal-page-back" href={home}>
          <ArrowLeft size={17} aria-hidden="true" />
          {isUpdate ? "Back to recent updates" : "Back to homepage"}
        </a>
        {loading && !data ? <SectionFallback /> : promotion ? (
          <article>
            <p className="internal-page-kicker">{isUpdate ? "Recent update" : "Featured banner"}</p>
            <h1 className="mt-3 font-display text-3xl font-bold sm:text-5xl">{promotion.title}</h1>
            {promotion.imageUrl && (
              <OptimizedImage
                src={promotion.imageUrl}
                alt={promotion.alt}
                width={960}
                height={720}
                sizes="(min-width: 900px) 864px, calc(100vw - 2rem)"
                fetchPriority="high"
                className="mt-6 h-auto w-full max-w-3xl rounded-2xl object-contain"
              />
            )}
            <p className="mt-5 whitespace-pre-line text-lg text-muted-foreground">{promotion.description}</p>
            {promotion.code && <p className="mt-4">Offer code <strong>{promotion.code}</strong></p>}
            {promotion.destination && (
              <a className="offer-card-button mt-6 w-fit" href={promotion.destination}>
                {promotion.action} <ArrowRight size={17} aria-hidden="true" />
              </a>
            )}
          </article>
        ) : (
          <section>
            <h1 className="font-display text-3xl font-bold">{error || data?.serviceCatalogueUnavailable ? "Temporarily unavailable" : "This update is no longer available"}</h1>
            <p className="mt-3 text-muted-foreground">Visit the homepage to see the latest offers and featured products.</p>
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}
