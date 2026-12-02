import { klHolidays } from "@/lib/server/holidays";
import { reply } from "@/lib/server/otp";
import { todayKL } from "@/lib/sprint";

// Whether today is a KL public holiday, for the landing page (before sign-in).
// Public information only: the holiday's name, nothing about the team.
export async function GET() {
  const today = todayKL();
  const [h] = await klHolidays(today, today);
  return reply({ holiday: h ? h.name : null });
}
