import Discovery from "@/components/Discovery";
import TopNavigation from "@/components/TopNavigation";
import Link from "next/link";
import "./discovery.css";
export default function Page() {
  return (
    <main className="disc">
      <TopNavigation active="screening" />
      <Link href="/screening">← 株式スクリーニング</Link>
      <h1>自律探索</h1>
      <Discovery />
    </main>
  );
}
