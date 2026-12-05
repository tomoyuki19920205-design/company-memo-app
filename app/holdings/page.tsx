import AuthenticatedAlertsPage from "@/components/tdnet-alerts/AuthenticatedAlertsPage";
import "./holdings.css";

const KABUTEC_URL = "https://www.kabutec.jp/hoyuu/";

export default function HoldingsPage() {
    return (
        <AuthenticatedAlertsPage activePage="holdings">
            <main className="holdings-content">
                <div className="holdings-toolbar">
                    <a href={KABUTEC_URL} target="_blank" rel="noopener noreferrer">
                        株テクを別タブで開く
                    </a>
                </div>
                <iframe
                    src={KABUTEC_URL}
                    title="株テク 大量保有報告書検索"
                    referrerPolicy="strict-origin-when-cross-origin"
                    sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                />
            </main>
        </AuthenticatedAlertsPage>
    );
}
