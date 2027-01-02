import { Hero } from "@/components/sections/hero";
import { HomeServices } from "@/components/sections/home-services";
import { HomeBanners } from "@/components/sections/home-banners";
import { HomeContactCta } from "@/components/sections/home-contact-cta";
import { BookingSearchWidget } from "@/components/sections/booking-search-widget";
import { Container } from "@/components/container";
import { getPublicCatalog } from "@/lib/services";
import { getTestDataFlag } from "@/lib/test-data-flag";

export default async function Home() {
  const [catalog, testData] = await Promise.all([getPublicCatalog(), getTestDataFlag()]);
  return (
    <div className="bg-background">
      <Hero />
      <section id="start-request" className="scroll-mt-24 pb-14">
        <Container className="grid gap-12">
          <HomeServices catalog={catalog} />
          {/* Prices count as approved only when the API says they are not test data. */}
          <BookingSearchWidget initialCatalog={catalog} pricesApproved={testData === false} />
        </Container>
      </section>
      <HomeBanners />
      <HomeContactCta />
    </div>
  );
}
