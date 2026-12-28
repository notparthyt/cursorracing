import { BikeGarage } from "@/components/bikes/BikeGarage";
import { NoBrowserTranslate } from "@/components/NoBrowserTranslate";

export const metadata = { title: "Moto Garage | CursorRacing" };
export default function BikesPage() {
  return <main className="min-h-dvh bg-[#0b0e12] text-[#edf1f5]"><NoBrowserTranslate /><BikeGarage /></main>;
}
