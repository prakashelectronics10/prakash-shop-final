import { useState } from "react";
import {
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  IndianRupee,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useSiteData } from "../../context/SiteDataContext";
import { getWhatsappHref, REPAIR_WHATSAPP_NUMBER } from "../../utils/contactDefaults";
import { getSeedImageAspectRatio } from "../../utils/media";
import { getServiceBookingHref } from "../../utils/routes";
import { getServiceWhatsAppDraft } from "../../utils/serviceWhatsAppDraft";
import { Footer } from "./Footer";
import { Navbar } from "./Navbar";
import { OptimizedImage } from "./OptimizedImage";
import { ServiceAskAI } from "./ProductAskAI";
import { getIcon } from "./iconMap";
import { WhatsAppSuggestionButton } from "./WhatsAppSuggestionButton";
import "./LearnMore.css";

function readInitialServices() {
  const data = document.getElementById("initial-repair-services")?.textContent;
  if (!data) return [];
  try {
    const services = JSON.parse(data);
    return Array.isArray(services) ? services : [];
  } catch {
    return [];
  }
}

export function LearnMore() {
  const params = new URLSearchParams(window.location.search);
  const slugs = params.getAll("service");
  const service = slugs.length === 1 ? slugs[0].trim() : "";
  const { products, loading, error, data, contact } = useSiteData();
  const [initialServices] = useState(readInitialServices);
  const catalogueUnavailable = Boolean(error || data?.serviceCatalogueUnavailable);
  const source = initialServices.length && (!data || loading || catalogueUnavailable) ? initialServices : products;
  const services = source.filter((item) => item.slug && item.title && item.isActive !== false);
  const product = service ? services.find((item) => item.slug === service) : null;
  const directoryLoading = loading && !services.length;
  const missing = !directoryLoading && Boolean(service || slugs.length > 1);

  return (
    <div className="App repair-services-page">
      <Navbar />
      <main className="repair-services-main">
        {product ? <ServiceDetails product={product} related={services.filter((item) => item.slug !== product.slug)} /> : (
          <ServiceDirectory
            services={services}
            loading={directoryLoading}
            missing={missing}
            catalogueUnavailable={catalogueUnavailable}
            whatsappHref={getWhatsappHref(contact)}
          />
        )}
      </main>
      <Footer />
    </div>
  );
}

function ServiceDirectory({ services, loading, missing, catalogueUnavailable, whatsappHref }) {
  const missingMessage = catalogueUnavailable
    ? "We couldn’t load this service. Please try again shortly."
    : "This service is currently unavailable.";

  return (
    <div className="repair-directory">
      <header className="repair-directory-heading">
        <div>
          <h1 className="font-display">{missing ? "Service unavailable" : <>Browse <span className="text-gradient">repair services</span></>}</h1>
          <p>{missing ? missingMessage : "See which appliances Prakash Electronics repairs in Chitarpur, what the diagnosis covers, and how to book a repair."}</p>
        </div>
        <div className="repair-directory-actions">
          <a className="repair-directory-book" href={getServiceBookingHref()}>
            <CalendarCheck size={18} aria-hidden="true" />
            Book a repair
          </a>
          <WhatsAppSuggestionButton href={whatsappHref} />
        </div>
      </header>

      {loading ? <p className="repair-directory-message" role="status">Loading repair services…</p> : null}
      {!loading && !services.length && !missing ? (
        <p className="repair-directory-message" role="status">
          {catalogueUnavailable ? "We couldn’t load the service list. Please try again shortly." : "There are no repair services listed right now."}
        </p>
      ) : null}
      {services.length > 0 && (
        <ul className="repair-directory-grid" aria-label="Repair services">
          {services.map((service) => <ServiceDirectoryCard key={service.slug} service={service} />)}
        </ul>
      )}
    </div>
  );
}

function ServiceDirectoryCard({ service }) {
  const Icon = getIcon(service.iconName || service.icon || service.iconKey, Wrench);
  const iconImage = service.iconImageUrl || service.iconUrl;
  const description = service.shortDescription || service.description;
  const detailHref = `/learn-more?service=${encodeURIComponent(service.slug)}`;

  return (
    <li>
      <a className="repair-directory-card" href={detailHref}>
        <span className="repair-directory-icon" aria-hidden="true">
          {iconImage ? (
            <OptimizedImage src={iconImage} alt="" width={40} height={40} maxWidth={120} sizes="40px" />
          ) : <Icon size={24} />}
        </span>
        <span className="repair-directory-card-copy">
          <strong>{service.title}</strong>
          {description ? <span>{description}</span> : null}
        </span>
        <ChevronRight className="repair-directory-arrow" size={18} aria-hidden="true" />
      </a>
    </li>
  );
}

function ServiceDetails({ product, related }) {
  const { title } = product;
  const gallery = [...new Map((product.gallery || []).filter((image) => image?.url).map((image) => [image.url, image])).values()];
  const cover = product.imageUrl ? { url: product.imageUrl, alt: title } : gallery[0];
  const imageUrl = cover?.url;
  const photos = gallery.filter(({ url }) => url !== imageUrl);
  const detail = product.detail || {};
  const whatsappHref = getWhatsappHref({ whatsappNumber: REPAIR_WHATSAPP_NUMBER }, getServiceWhatsAppDraft(product));
  // An uncropped seed photo may need more pixels across to fill a portrait frame.
  const imageScale = Math.max(1, getSeedImageAspectRatio(imageUrl) * 4 / 3);
  const imageSizes = `min(${Math.ceil(480 * imageScale)}px, calc(${100 * imageScale}vw - ${32 * imageScale}px))`;

  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-30" />
      <div className="pointer-events-none absolute -right-32 top-10 hidden h-96 w-96 rounded-full bg-gradient-primary opacity-20 blur-3xl md:block" />
      <div className="relative mx-auto max-w-7xl px-4">
        <a href="/learn-more" className="internal-page-back">
          <ArrowLeft size={17} aria-hidden="true" />
          Back to services
        </a>

        <section className="mt-8 grid gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
          <div>
            <div className="service-ask-ai-row">
              <span className="service-ask-ai-label inline-flex items-center gap-2 rounded-full glass px-4 py-1.5 text-xs font-medium text-accent">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {detail.eyebrow || product?.badge || "Professional electronics service"}
              </span>
              <ServiceAskAI service={product} />
            </div>
            <h1 className="mt-5 font-display text-4xl font-bold leading-tight sm:text-5xl md:text-6xl">
              {title} <span className="text-gradient">by Prakash Electronics</span>
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
              {detail.overview || product?.description || "Contact us and we will guide you with diagnosis, pricing, and repair options."}
            </p>

            <ul className="mt-6 flex flex-wrap gap-2" aria-label="Service benefits">
              <TrustChip icon={Clock} title="Quick Check" />
              <TrustChip icon={IndianRupee} title="Fair Price" />
              <TrustChip icon={ShieldCheck} title="Tested Work" />
            </ul>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <a href={getServiceBookingHref(product?.slug)} className="inline-flex items-center gap-2 rounded-xl bg-gradient-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground shadow-glow transition-transform hover:scale-105">
                <CalendarCheck className="h-4 w-4" />
                Book this service
              </a>
              <WhatsAppSuggestionButton href={whatsappHref} />
            </div>
          </div>

          <div className="service-detail-visual">
            <div className="pointer-events-none absolute -inset-5 hidden rounded-[2rem] bg-gradient-primary opacity-30 blur-2xl md:block" />
            <div className={`service-detail-media relative overflow-hidden rounded-3xl border-glow shadow-elegant${imageUrl ? " service-detail-media--portrait" : ""}`}>
              {imageUrl && (
                <OptimizedImage
                  src={imageUrl}
                  alt={cover.alt || title}
                  width={480}
                  height={640}
                  maxWidth={1440}
                  aspectRatio="3:4"
                  sizes={imageSizes}
                  fetchPriority="high"
                  className="service-detail-photo"
                />
              )}
              <div className="service-detail-promise">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-primary shadow-glow">
                  <Wrench className="h-5 w-5 text-primary-foreground" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="service-detail-promise-label">Service promise</p>
                  <p className="font-display text-base font-semibold leading-snug sm:text-lg">Diagnose first, repair right</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-14 grid gap-6 lg:grid-cols-3">
          <Panel title="Best For">
            {(detail.idealFor || []).map((item) => (
              <ListItem key={item}>{item}</ListItem>
            ))}
          </Panel>
          <Panel title="Repair Process">
            {(detail.steps || []).map((item, index) => (
              <ListItem key={item} index={index + 1}>{item}</ListItem>
            ))}
          </Panel>
          <Panel title="What You Get">
            {(detail.features || []).map((item) => (
              <ListItem key={item}>{item}</ListItem>
            ))}
          </Panel>
        </section>
        {photos.length > 0 && (
          <section className="mt-12" aria-labelledby="repair-gallery-heading">
            <h2 className="mb-4 font-display text-2xl font-bold" id="repair-gallery-heading">{title} photos</h2>
            <ul className="grid grid-cols-2 gap-4 md:grid-cols-3">
              {photos.map(({ url, alt }) => (
                <li key={url}>
                  <OptimizedImage src={url} alt={alt || title} width={480} height={360} maxWidth={960}
                    aspectRatio="4:3" sizes="(min-width: 768px) 33vw, 50vw" className="aspect-[4/3] w-full rounded-2xl object-cover" />
                </li>
              ))}
            </ul>
          </section>
        )}
        {related.length > 0 && (
          <nav className="mt-12" aria-labelledby="related-repairs-heading">
            <h2 className="mb-4 font-display text-2xl font-bold" id="related-repairs-heading">More repair services</h2>
            <ul className="grid gap-3 md:grid-cols-2">
              {related.map((service) => <ServiceDirectoryCard key={service.slug} service={service} />)}
            </ul>
          </nav>
        )}
      </div>
    </div>
  );
}

function TrustChip({ icon: Icon, title }) {
  return (
    <li className="service-detail-trust-chip">
      <Icon size={15} aria-hidden="true" />
      {title}
    </li>
  );
}

function Panel({ title, children }) {
  return (
    <div className="rounded-3xl glass-strong border-glow p-6 shadow-card">
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <div className="mt-5 space-y-3">{children}</div>
    </div>
  );
}

function ListItem({ children, index }) {
  return (
    <div className="flex gap-3 rounded-2xl glass p-3 text-sm text-muted-foreground">
      <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-primary text-xs font-bold text-primary-foreground">
        {index ?? <CheckCircle2 className="h-4 w-4" />}
      </div>
      <span>{children}</span>
    </div>
  );
}
