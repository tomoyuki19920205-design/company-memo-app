import EarningsCalendar from "@/components/EarningsCalendar";
import { readSchedules } from "@/lib/earnings-calendar-store";
import "./calendar.css";
export const dynamic="force-dynamic";
export default async function EarningsCalendarPage({searchParams}:{searchParams:Promise<{date?:string}>}) {
  const {date}=await searchParams;
  const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const dates=[...new Set((await readSchedules()).map(s=>s.date).filter(Boolean))].sort();
  return <EarningsCalendar initialDate={date && dates.includes(date) ? date : dates.find(d=>d>=today)??dates.at(-1)??today} />;
}
