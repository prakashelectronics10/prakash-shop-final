import { trackPublicPage } from "./utils/websiteAnalytics";
import { Suspense, lazy, useEffect } from 'react';
import { SiteDataProvider } from './context/SiteDataContext';
import { CartProvider } from './context/CartContext';
import { Navbar } from './components/site/Navbar';
import { Hero } from './components/site/Hero';
import { SectionFallback } from './components/site/SectionFallback';
import { CartFloatingButton } from './components/site/CartFloatingButton';
import { CANONICAL_WIRING_PARTS_PATH, getSiteOgImage, getWiringPartsPath, isLegacyWiringPartsPath } from './utils/routes';

const LearnMore = lazy(() => import('./components/site/LearnMore').then((module) => ({ default: module.LearnMore })));
const Booking = lazy(() => import('./components/site/Booking').then((module) => ({ default: module.Booking })));
const ProjectsPartsPage = lazy(() => import('./components/site/ProjectsPartsPage').then((module) => ({ default: module.ProjectsPartsPage })));
const ProjectPartDetailPage = lazy(() => import('./components/site/ProjectsPartsPage').then((module) => ({ default: module.ProjectPartDetailPage })));
const ScienceAIPage = lazy(() => import('./components/site/ScienceAIPage').then((module) => ({ default: module.ScienceAIPage })));
const ShopProductsPage = lazy(() => import('./components/site/ShopProductsPage').then((module) => ({ default: module.ShopProductsPage })));
const ProductDetailPage = lazy(() => import('./components/site/ShopProductsPage').then((module) => ({ default: module.ProductDetailPage })));
const PromotionPage = lazy(() => import('./components/site/PromotionPage').then((module) => ({ default: module.PromotionPage })));
const CartPage = lazy(() => import('./components/site/CartPage').then((module) => ({ default: module.CartPage })));
const CheckoutPage = lazy(() => import('./components/site/CheckoutPage').then((module) => ({ default: module.CheckoutPage })));
const OrderTrackingPage = lazy(() => import('./components/site/OrderTrackingPage').then((module) => ({ default: module.OrderTrackingPage })));
const AdminApp = lazy(() => import('./admin/AdminApp'));
const GalleryPage = lazy(() => import('./components/site/GalleryPage').then((module) => ({ default: module.GalleryPage })));
const HomeSections = lazy(() => import('./components/site/HomeSections'));
const FloatingUI = lazy(() => import('./components/site/FloatingUI').then((module) => ({ default: module.FloatingUI })));
const FirstVisitSuggestions = lazy(() => import('./components/site/FirstVisitSuggestions').then((module) => ({ default: module.FirstVisitSuggestions })));
const Footer = lazy(() => import('./components/site/Footer').then((module) => ({ default: module.Footer })));
const AboutPage = lazy(() => import('./components/site/AboutPage').then((module) => ({ default: module.AboutPage })));
const ContactPage = lazy(() => import('./components/site/ContactPage').then((module) => ({ default: module.ContactPage })));
const PrivacyPolicyPage = lazy(() => import('./components/site/LegalPages').then((module) => ({ default: module.PrivacyPolicyPage })));
const TermsConditionsPage = lazy(() => import('./components/site/LegalPages').then((module) => ({ default: module.TermsConditionsPage })));
const ShippingPolicyPage = lazy(() => import('./components/site/LegalPages').then((module) => ({ default: module.ShippingPolicyPage })));
const ReturnRefundPolicyPage = lazy(() => import('./components/site/LegalPages').then((module) => ({ default: module.ReturnRefundPolicyPage })));

const SITE_URL = 'https://prakashelectronics.in';
const ADMIN_ROUTE = '/prakash-control-panel@1999';
const LEGACY_PAGE_ROUTES = {
  'learn-more': '/learn-more',
  booking: '/booking',
  gallery: '/gallery',
  about: '/about',
  contact: '/contact',
  products: '/products',
  'projects-parts': CANONICAL_WIRING_PARTS_PATH,
  'pulse-ai': '/pulse-ai',
  'science-ai': '/pulse-ai',
  cart: '/cart',
};

const routeMeta = [
  {
    match: (path) => path === '/pulse-ai' || path === '/science-ai',
    title: 'Pulse AI by Prakash Electronics | Prakash Electronics and Electricals',
    description: 'Pulse AI helps you find suitable electronics products, wiring accessories, repair guidance, offers, and service-booking options from Prakash Electronics.',
    keywords: 'Pulse AI, electronics shop, home appliances repairing, cooler repairing, AC repairing, wiring accessories, RGB lights, repair assistant, Prakash Electronics',
    ogImageAlt: 'Pulse AI by Prakash Electronics',
  },
  {
    match: (path) => path === '/products' || path.startsWith('/products/'),
    title: 'Electronics Shop Products in Chitarpur | Prakash Electronics',
    description: 'Browse electronics shop products, wiring accessories, RGB lights, electrical parts, and accessories from Prakash Electronics and Electricals in Chitarpur.',
    keywords: 'electronics shop, wiring accessories, RGB lights, electrical accessories, electronics parts, shop products Chitarpur',
    ogImageAlt: 'Prakash Electronics shop products',
    ogImageType: 'image/jpeg',
    ogImageWidth: 1200,
    ogImageHeight: 630,
  },
  {
    match: (path) => path === CANONICAL_WIRING_PARTS_PATH || path === '/projects-parts' || path.startsWith(`${CANONICAL_WIRING_PARTS_PATH}/`) || path.startsWith('/projects-parts/'),
    title: 'Wiring Accessories in Chitarpur | Prakash Electronics',
    description: 'Buy wiring accessories, switches, sockets, wires, MCBs, and electrical fittings by category and brand from Prakash Electronics in Chitarpur.',
    keywords: 'wiring accessories, switches, sockets, electrical fittings, MCB, wiring products Chitarpur',
    ogImageAlt: 'Prakash Electronics wiring accessories',
  },
  {
    match: (path) => path === '/booking',
    title: 'Book Electronics Repair in Chitarpur | Prakash Electronics',
    description: 'Book TV repair, fan repair, cooler repairing, AC repairing, speaker repair, home appliances repairing, or electronics product requests with Prakash Electronics and Electricals.',
    keywords: 'home appliances repairing, cooler repairing, AC repairing, TV repair, fan repair, book repair Chitarpur',
  },
  {
    match: (path) => path === '/gallery',
    title: 'Gallery | Prakash Electronics and Electricals Chitarpur',
    description: 'Browse workshop photos, repair work, electronics products, and shop moments from Prakash Electronics and Electricals in Chitarpur, Ramgarh.',
    keywords: 'Prakash Electronics gallery, repair photos, electronics shop gallery Chitarpur, workshop photos',
  },
  {
    match: (path) => path === '/about',
    title: 'About Prakash Electronics | Trusted Since 2000',
    description: 'Learn about Prakash Electronics and Electricals, serving Chitarpur with electronics sales, practical diagnostics, genuine parts, and dependable repair service since 2000.',
    keywords: 'about Prakash Electronics, electronics repair Chitarpur, electronics shop since 2000, appliance repair Ramgarh',
  },
  {
    match: (path) => path === '/contact',
    title: 'Contact Prakash Electronics | Chitarpur, Jharkhand',
    description: 'Call, WhatsApp, email, or visit Prakash Electronics and Electricals in Chitarpur for electronics products, wiring accessories, and repair support.',
    keywords: 'contact Prakash Electronics, electronics shop Chitarpur, repair contact Ramgarh, WhatsApp electronics repair',
  },
  {
    match: (path) => path === '/privacy-policy',
    title: 'Privacy Policy | Prakash Electronics',
    description: 'Read how Prakash Electronics collects, uses, protects, and manages information for orders, repair bookings, payments, and website services.',
    keywords: 'Prakash Electronics privacy policy, customer data, order privacy, Razorpay payment privacy',
  },
  {
    match: (path) => path === '/terms-and-conditions',
    title: 'Terms & Conditions | Prakash Electronics',
    description: 'Read the terms for using the Prakash Electronics website, ordering products, making payments, arranging delivery, and booking repairs.',
    keywords: 'Prakash Electronics terms and conditions, product order terms, repair booking terms, delivery terms',
  },
  {
    match: (path) => path === '/shipping-policy',
    title: 'Shipping Policy | Prakash Electronics',
    description: 'Read delivery areas, charges, tracking, delivery attempts, and failed-delivery refund information for Prakash Electronics orders.',
    keywords: 'Prakash Electronics shipping policy, delivery policy, order tracking',
  },
  {
    match: (path) => path === '/return-refund-policy',
    title: 'Return & Refund Policy | Prakash Electronics',
    description: 'Review the final-order, no-cancellation, no-return, and no-refund policy for paid Prakash Electronics product orders.',
    keywords: 'Prakash Electronics final order policy, no return policy, no refund policy, order terms',
  },
  {
    match: (path) => path === '/learn-more',
    title: 'Electronics Repair Services | Prakash Electronics Chitarpur',
    description: 'Explore electronics and home-appliance repair services from Prakash Electronics in Chitarpur, including TV, fan, cooler, AC, and speaker repairs.',
    keywords: 'electronics repair services Chitarpur, TV repair, fan repair, cooler repair, AC repair, speaker repair',
  },
  {
    match: (path) => path === '/cart',
    title: 'Cart | Prakash Electronics and Electricals',
    description: 'Review selected electronics products and wiring accessories before booking with Prakash Electronics and Electricals.',
    keywords: 'electronics shop cart, wiring accessories, electronics parts',
    robots: 'noindex, nofollow',
  },
  {
    match: (path) => path === '/checkout',
    title: 'Secure Checkout | Prakash Electronics',
    description: 'Complete delivery details and pay securely for your Prakash Electronics order.',
    keywords: 'Prakash Electronics checkout, secure Razorpay payment',
    robots: 'noindex, nofollow',
  },
  {
    match: (path) => path === '/orders',
    title: 'Track Order | Prakash Electronics',
    description: 'Track a Prakash Electronics order using your secure Order ID.',
    keywords: 'track order, Prakash Electronics order status',
    robots: 'noindex, nofollow',
  },
  {
    match: (path) => path.startsWith('/product/') || path.startsWith('/product-detail/'),
    title: 'Product Detail | Prakash Electronics and Electricals',
    description: 'View electronics product details, availability, price, and booking options at Prakash Electronics and Electricals.',
    keywords: 'electronics shop, product detail, wiring accessories, electrical accessories',
  },
  {
    match: (path) => path.startsWith(ADMIN_ROUTE),
    title: 'Admin | Prakash Electronics',
    description: 'Prakash Electronics admin panel.',
    robots: 'noindex, nofollow',
  },
];

const defaultMeta = {
  title: 'Prakash Electronics and Electricals | Electronics Repair in Chitarpur',
  description: 'Prakash Electronics and Electricals, Chitarpur provides electronics shop products, home appliance repair, cooler repair, AC repair, wiring accessories, and dependable electrical service in Ramgarh, Jharkhand.',
  keywords: 'electronics shop, home appliances repairing, cooler repairing, AC repairing, wiring accessories, electrical accessories, TV repair, fan repair, electronics parts, shop in Chitarpur',
  robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
};

function upsertMeta(selector, attributeName, attributeValue, content) {
  let element = document.head.querySelector(selector);
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attributeName, attributeValue);
    document.head.appendChild(element);
  }
  element.setAttribute('content', content);
}

function updateAmpHtmlLink(pathname) {
  const cleanPath = String(pathname || '/').replace(/\/+$/, '') || '/';
  const ampPath = cleanPath === '/products' ? '/amp/products'
    : cleanPath === CANONICAL_WIRING_PARTS_PATH ? '/amp/wiring-parts' : '';
  let ampLink = document.head.querySelector('link[rel="amphtml"]');
  if (!ampPath) {
    ampLink?.remove();
    return;
  }
  if (!ampLink) {
    ampLink = document.createElement('link');
    ampLink.setAttribute('rel', 'amphtml');
    document.head.appendChild(ampLink);
  }
  ampLink.setAttribute('href', `${SITE_URL}${ampPath}`);
}

function updateRouteMeta(pathname, search = '') {
  if (document.head.querySelector('link[rel="canonical"][data-server-detail-seo]')) return;
  const normalizedPath = pathname === '/science-ai' ? '/pulse-ai' : pathname;
  const meta = routeMeta.find((item) => item.match(normalizedPath)) || defaultMeta;
  const canonicalPath = normalizedPath === '/' ? '/' : normalizedPath.replace(/\/$/, '');
  const searchParams = new URLSearchParams(search);
  const service = canonicalPath === '/learn-more' ? String(searchParams.get('service') || '').trim() : '';
  const canonicalUrl = `${SITE_URL}${canonicalPath}${service ? `?service=${encodeURIComponent(service)}` : ''}`;
  const keywords = meta.keywords || defaultMeta.keywords;
  const ogImage = meta.ogImage || `${SITE_URL}${getSiteOgImage(canonicalPath)}`;
  const ogImageAlt = meta.ogImageAlt || meta.title;
  let canonical = document.head.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    document.head.appendChild(canonical);
  }

  document.title = meta.title;
  canonical.setAttribute('href', canonicalUrl);
  updateAmpHtmlLink(pathname);
  upsertMeta('meta[name="description"]', 'name', 'description', meta.description);
  upsertMeta('meta[name="keywords"]', 'name', 'keywords', keywords);
  upsertMeta('meta[name="robots"]', 'name', 'robots', meta.robots || defaultMeta.robots);
  upsertMeta('meta[name="googlebot"]', 'name', 'googlebot', meta.robots || defaultMeta.robots);
  upsertMeta('meta[property="og:type"]', 'property', 'og:type', 'website');
  upsertMeta('meta[property="og:title"]', 'property', 'og:title', meta.title);
  upsertMeta('meta[property="og:description"]', 'property', 'og:description', meta.description);
  upsertMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
  upsertMeta('meta[property="og:image"]', 'property', 'og:image', ogImage);
  upsertMeta('meta[property="og:image:secure_url"]', 'property', 'og:image:secure_url', ogImage);
  upsertMeta('meta[property="og:image:type"]', 'property', 'og:image:type', meta.ogImageType || 'image/jpeg');
  upsertMeta('meta[property="og:image:alt"]', 'property', 'og:image:alt', ogImageAlt);
  upsertMeta('meta[property="og:image:width"]', 'property', 'og:image:width', String(meta.ogImageWidth || 1200));
  upsertMeta('meta[property="og:image:height"]', 'property', 'og:image:height', String(meta.ogImageHeight || 630));
  upsertMeta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
  upsertMeta('meta[name="twitter:title"]', 'name', 'twitter:title', meta.title);
  upsertMeta('meta[name="twitter:description"]', 'name', 'twitter:description', meta.description);
  upsertMeta('meta[name="twitter:image"]', 'name', 'twitter:image', ogImage);
  upsertMeta('meta[name="twitter:image:alt"]', 'name', 'twitter:image:alt', ogImageAlt);
  document.documentElement.dataset.routeOgImage = meta.ogImage ? '1' : '';
}

function LazyScreen({ children }) {
  return <Suspense fallback={<SectionFallback />}>{children}</Suspense>;
}

function NotFoundPage() {
  return (
    <PublicShell>
      <div className="App min-h-screen bg-background text-foreground">
        <Navbar />
        <main className="not-found-page">
          <section className="not-found-card" aria-labelledby="not-found-title">
            <p className="not-found-code" aria-hidden="true">404</p>
            <p className="not-found-kicker">Page not found</p>
            <h1 id="not-found-title">This page is not available</h1>
            <p className="not-found-copy">The link may be outdated. Continue to the shop or return to the homepage.</p>
            <div className="not-found-actions">
              <a className="primary" href="/">Go to homepage</a>
              <a href="/products">Browse products</a>
            </div>
          </section>
        </main>
        <Footer />
      </div>
    </PublicShell>
  );
}

function PublicShell({ children, siteData = true, showFloatingActions = true, showVisitorSuggestions = showFloatingActions }) {
  useEffect(() => {
    document.body.classList.add('public-light-theme');
    return () => document.body.classList.remove('public-light-theme');
  }, []);

  useEffect(() => {
    // Wait for legacy URL canonicalization. StrictMode's setup/cleanup cycle
    // cannot count the same document twice.
    const timer = window.setTimeout(() => trackPublicPage(), 0);
    const visible = () => { if (document.visibilityState === "visible") trackPublicPage(); };
    const restored = (event) => { if (event.persisted) trackPublicPage({ force: true }); };
    const navigate = () => trackPublicPage();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", restored);
    window.addEventListener("popstate", navigate);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("popstate", navigate);
    };
  }, []);

  const content = (
    <CartProvider>
      {children}
      {showFloatingActions ? (
        <Suspense fallback={null}>
          <FloatingUI />
        </Suspense>
      ) : null}
      {showFloatingActions ? <CartFloatingButton /> : null}
      {showVisitorSuggestions ? (
        <Suspense fallback={null}>
          <FirstVisitSuggestions />
        </Suspense>
      ) : null}
    </CartProvider>
  );

  const themedContent = <div className="public-site-theme">{content}</div>;
  return siteData ? <SiteDataProvider>{themedContent}</SiteDataProvider> : themedContent;
}

function App() {
  const search = window.location.search;
  const path = window.location.pathname;
  const marketingOfferId = /^\/updates\/(?:%7b%7b1%7d%7d|\{\{1\}\})([a-f0-9]{24})\/?$/i.exec(path)?.[1];
  const promotionPath = marketingOfferId ? '/updates/' + marketingOfferId.toLowerCase() : path.replace(/\/$/, '');

  useEffect(() => {
    const params = new URLSearchParams(search);
    const pathname = window.location.pathname;
    if (marketingOfferId) {
      window.history.replaceState({}, '', promotionPath + search + window.location.hash);
      updateRouteMeta(promotionPath, search);
      return;
    }
    const legacyPage = String(params.get('page') || '').trim().toLowerCase();
    const legacyDestination = pathname === '/' ? LEGACY_PAGE_ROUTES[legacyPage] : '';
    if (legacyDestination) {
      const service = legacyPage === 'learn-more' ? String(params.get('service') || '').trim() : '';
      const nextSearch = service ? `?service=${encodeURIComponent(service)}` : '';
      window.history.replaceState({}, '', `${legacyDestination}${nextSearch}`);
      updateRouteMeta(legacyDestination, nextSearch);
      return;
    }
    if (
      pathname === '/science-ai'
      || params.get('page') === 'science-ai'
    ) {
      window.history.replaceState({}, '', '/pulse-ai');
      updateRouteMeta('/pulse-ai', '');
      return;
    }

    if (isLegacyWiringPartsPath(pathname) || params.get('page') === 'projects-parts') {
      window.history.replaceState({}, '', getWiringPartsPath());
      updateRouteMeta(CANONICAL_WIRING_PARTS_PATH, '');
      return;
    }

    updateRouteMeta(pathname, search);
  }, [marketingOfferId, promotionPath, search]);

  const params = new URLSearchParams(search);

  if (
    window.location.pathname === ADMIN_ROUTE ||
    window.location.pathname.startsWith(`${ADMIN_ROUTE}/`)
  ) {
    return (
      <LazyScreen>
        <AdminApp />
      </LazyScreen>
    );
  }

  if (/^\/learn-more\/?$/.test(window.location.pathname) || (window.location.pathname === '/' && params.get('page') === 'learn-more')) {
    return (
      <PublicShell>
        <LazyScreen>
          <LearnMore />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/booking' || params.get('page') === 'booking') {
    return (
      <PublicShell showVisitorSuggestions={false}>
        <LazyScreen>
          <Booking />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (/^\/(?:highlights|updates)\/[a-f0-9]{24}$/.test(promotionPath)) {
    return (
      <PublicShell>
        <LazyScreen>
          <PromotionPage path={promotionPath} />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/gallery' || params.get('page') === 'gallery') {
    return (
      <PublicShell>
        <LazyScreen>
          <GalleryPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/about' || params.get('page') === 'about') {
    return (
      <PublicShell>
        <LazyScreen>
          <AboutPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/contact' || params.get('page') === 'contact') {
    return (
      <PublicShell>
        <LazyScreen>
          <ContactPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/privacy-policy') {
    return (
      <PublicShell>
        <LazyScreen>
          <PrivacyPolicyPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/terms-and-conditions') {
    return (
      <PublicShell>
        <LazyScreen>
          <TermsConditionsPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/shipping-policy') {
    return (
      <PublicShell>
        <LazyScreen><ShippingPolicyPage /></LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/return-refund-policy') {
    return (
      <PublicShell>
        <LazyScreen><ReturnRefundPolicyPage /></LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/cart' || params.get('page') === 'cart') {
    return (
      <PublicShell showVisitorSuggestions={false}>
        <LazyScreen>
          <CartPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/checkout') {
    return (
      <PublicShell showVisitorSuggestions={false}>
        <LazyScreen>
          <CheckoutPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/orders') {
    return (
      <PublicShell showVisitorSuggestions={false}>
        <LazyScreen>
          <OrderTrackingPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === CANONICAL_WIRING_PARTS_PATH || params.get('page') === 'projects-parts') {
    return (
      <PublicShell>
        <LazyScreen>
          <ProjectsPartsPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === `${CANONICAL_WIRING_PARTS_PATH}/product-detail` || params.get('page') === 'project-part-detail') {
    return (
      <PublicShell>
        <LazyScreen>
          <ProjectPartDetailPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (/^\/(?:product|product-detail)\/[^/]+\/?$/.test(window.location.pathname)) {
    return (
      <PublicShell>
        <LazyScreen>
          <ProductDetailPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname === '/products' || params.get('page') === 'products') {
    return (
      <PublicShell>
        <LazyScreen>
          <ShopProductsPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (
    window.location.pathname === '/pulse-ai'
    || window.location.pathname === '/science-ai'
    || params.get('page') === 'pulse-ai'
    || params.get('page') === 'science-ai'
  ) {
    return (
      <PublicShell siteData={false} showFloatingActions={false}>
        <LazyScreen>
          <ScienceAIPage />
        </LazyScreen>
      </PublicShell>
    );
  }

  if (window.location.pathname !== '/') {
    return <NotFoundPage />;
  }

  return (
    <PublicShell>
      <div className="App">
        <Navbar />
        <Hero />
        <Suspense fallback={null}>
          <HomeSections />
        </Suspense>
      </div>
    </PublicShell>
  );
}

export default App;
