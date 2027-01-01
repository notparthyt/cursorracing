import { TrackGate } from "@/components/TrackGate";
import { AccountDialogs } from "@/components/account/AccountDialogs";
import { OfficialSiteGate } from "@/components/OfficialSiteGate";
import { NoBrowserTranslate } from "@/components/NoBrowserTranslate";
import { SITE_DESCRIPTION } from "@/lib/site";

export default function FreeRoamPage() {
  // Keep old Free Roam links working while using the same simulator, renderer, and room system as /play.
  return (
    <main translate="no" className="h-dvh w-screen overflow-hidden bg-lc-void">
      <NoBrowserTranslate />
      <h1 className="sr-only">CursorRacing Free Roam</h1>
      <p className="sr-only">{SITE_DESCRIPTION}</p>
      <OfficialSiteGate>
        <TrackGate initialTrackId="carla_town13_slice" />
        <AccountDialogs />
      </OfficialSiteGate>
    </main>
  );
}
