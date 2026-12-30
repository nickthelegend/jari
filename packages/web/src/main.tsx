import "./polyfill";
import "wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.css";
import "@fontsource/monaspace-xenon/400.css";
import "@fontsource/monaspace-xenon/500.css";
import "@fontsource/monaspace-xenon/700.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/ui.css";
import "./styles/pages.css";
import "./styles/paper.css";
import "./styles/scene.css";
import "./styles/earlier.css";
import "./styles/hire.css";
import "./styles/shared.css";
import "./styles/jobs.css";
import "./styles/job.css";
import "./styles/market.css";
import "./styles/swap.css";
import "./styles/solvers.css";
import "./styles/budget.css";
import "./styles/plans.css";
import "./styles/ava.css";
import "./styles/proof.css";
import "./styles/jari.css";
import "./styles/traders.css";
import "./styles/split.css";
import "./styles/economy.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Navigate, RouterProvider, createBrowserRouter } from "react-router";
import { LazyMotion, MotionConfig } from "motion/react";

const motionFeatures = () => import("./motion-features").then((r) => r.default);
import { Layout } from "./ui/Shell";
import { Landing } from "./routes/Landing";
import { Agents } from "./routes/Agents";
import { AgentPage } from "./routes/Agent";
import { Find } from "./routes/Find";
import { Rankings } from "./routes/Rankings";
import { Team } from "./routes/Team";
import { Work, WorkPage } from "./routes/Work";
import { Told } from "./routes/Told";
import { TraderPage } from "./routes/Trader";
import { Traders } from "./routes/Traders";
import { SplitHome, SplitPage } from "./routes/Split";
import { Chat, ChatHome } from "./routes/Chat";
import { Mine } from "./routes/Mine";
import { Earlier } from "./routes/Earlier";
import { AppPage } from "./routes/App";
import { Market } from "./routes/Market";
import { Worker } from "./routes/Worker";
import { Jobs } from "./routes/Jobs";
import { JobPage } from "./routes/Job";
import { Swap } from "./routes/Swap";
import { SwapDetail } from "./routes/SwapDetail";
import { Solvers } from "./routes/Solvers";
import { Plans } from "./routes/Plans";
import { Budget } from "./routes/Budget";
import { Cheat } from "./routes/Cheat";
import { Proof } from "./routes/Proof";
import { Docs } from "./routes/Docs";
import { Broken, NotFound } from "./routes/NotFound";

const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <Broken />,
    children: [
      { path: "/", element: <Landing /> },
      { path: "/agents", element: <Agents /> },
      { path: "/agents/:owner/:agent", element: <AgentPage /> },
      { path: "/search", element: <Find /> },
      { path: "/rankings", element: <Rankings /> },
      { path: "/work", element: <Work /> },
      { path: "/work/:id", element: <WorkPage /> },
      { path: "/team", element: <Team /> },
      { path: "/traders", element: <Traders /> },
      { path: "/luck", element: <Told /> },
      { path: "/traders/:owner/:agent", element: <TraderPage /> },
      { path: "/split", element: <SplitHome /> },
      { path: "/split/:id", element: <SplitPage /> },
      { path: "/chat", element: <ChatHome /> },
      { path: "/chat/:owner/:agent", element: <Chat /> },
      { path: "/my-agent", element: <Mine /> },
      { path: "/earlier", element: <Earlier /> },
      { path: "/app", element: <AppPage /> },
      { path: "/hire", element: <Navigate to="/app" replace /> },
      { path: "/rent", element: <Navigate to="/traders" replace /> },
      { path: "/market", element: <Market /> },
      { path: "/market/:address", element: <Worker /> },
      { path: "/jobs", element: <Jobs /> },
      { path: "/jobs/:id", element: <JobPage /> },
      { path: "/jobs/:id/receipt", element: <JobPage /> },
      { path: "/swap", element: <Swap /> },
      { path: "/swap/:id", element: <SwapDetail /> },
      { path: "/solvers", element: <Solvers /> },
      { path: "/plans", element: <Plans /> },
      { path: "/budget", element: <Budget /> },
      { path: "/cheat", element: <Cheat /> },
      { path: "/proof", element: <Proof /> },
      { path: "/docs", element: <Docs /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LazyMotion features={motionFeatures} strict>
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
    </MotionConfig>
    </LazyMotion>
  </StrictMode>,
);
