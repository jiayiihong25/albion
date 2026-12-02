import { requireHouseMember } from "@/lib/house-member";
import { createClient } from "@/lib/supabase/server";
import { loadHouseLeaderboard, type HouseLeaderboard } from "@/lib/leaderboard";
import { HouseNav } from "@/components/house-nav";
import shell from "@/components/house-shell.module.css";
import { LeaderboardBoard } from "./leaderboard-board";

export default async function LeaderboardPage() {
  const member = await requireHouseMember("/leaderboard");
  const supabase = await createClient();

  let initialScores: HouseLeaderboard | null = null;
  let initialError: string | null = null;
  try {
    initialScores = await loadHouseLeaderboard(supabase);
  } catch {
    initialError = "Scores couldn’t load. Try again in a moment.";
  }

  return (
    <main className={shell.page}>
      <div className={shell.shell}>
        <HouseNav member={member} section="leaderboard" />
        <header className={shell.header}>
          <div>
            <h1>Leaderboard<span>.</span></h1>
            <p className={shell.subtitle}>All-time house score across dishes, bin runs, garbage day, and snipes.</p>
          </div>
          <span className={shell.houseTag}><span /> ALL-TIME STANDINGS</span>
        </header>
        <LeaderboardBoard
          member={member}
          initialScores={initialScores}
          initialError={initialError}
        />
        <footer className={shell.footer}><span>House time · Toronto</span></footer>
      </div>
    </main>
  );
}
