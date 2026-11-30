import { useEffect, useRef } from "react";
import { useSiteData } from "../../context/SiteDataContext";
import { About } from "./About";
import { BrandsMarquee } from "./BrandsMarquee";
import { Carousel3D } from "./Carousel3D";
import { Contact } from "./Contact";
import { Footer } from "./Footer";
import { Gallery } from "./Gallery";
import { Offers } from "./Offers";
import { QuickRouteCards } from "./QuickRouteCards";
import { Services } from "./Services";
import { ShopHighlights } from "./ShopHighlights";
import { Testimonials } from "./Testimonials";
import { TopProducts } from "./TopProducts";
import { TrendingProducts } from "./TrendingProducts";

export default function HomeSections() {
  const { loading } = useSiteData();
  const initialHash = useRef(window.location.hash);

  useEffect(() => {
    const hash = initialHash.current;
    if (loading || !hash) return;
    initialHash.current = "";
    if (window.scrollY || hash !== window.location.hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "instant" });
  }, [loading]);

  return (
    <>
      <BrandsMarquee />
      <main>
        <div id="offers" className="home-section-anchor"><Offers sectionId="" /></div>
        <div id="shop-highlights" className="home-section-anchor"><ShopHighlights sectionId="" /></div>
        <div id="services" className="home-section-anchor"><Services sectionId="" /></div>
        <div id="trending" className="home-section-anchor"><TrendingProducts sectionId="" /></div>
        <div id="top-products" className="home-section-anchor"><TopProducts sectionId="" /></div>
        <QuickRouteCards />
        <div id="gallery" className="home-section-anchor"><Gallery sectionId="" /></div>
        <div id="featured-repairs" className="home-section-anchor"><Carousel3D sectionId="" /></div>
        <div id="about" className="home-section-anchor"><About sectionId="" /></div>
        <div id="testimonials" className="home-section-anchor"><Testimonials sectionId="" /></div>
        <div id="contact" className="home-section-anchor"><Contact sectionId="" /></div>
      </main>
      <Footer />
    </>
  );
}
