import "./polyfill";
import "wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.css";
import "@fontsource/monaspace-xenon/400.css";
import "@fontsource/monaspace-xenon/500.css";
import "@fontsource/monaspace-xenon/700.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/ui.css";
import "./styles/pages.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router";
import { LazyMotion, MotionConfig } from "motion/react";

const motionFeatures = () => import("./motion-features").then((r) => r.default);
import { Layout } from "./ui/Shell";
import { Landing } from "./routes/Landing";
import { AppChat } from "./routes/AppChat";
import { Market, ProviderDetail } from "./routes/Market";
import { Jobs, JobDetail } from "./routes/Jobs";
import { Swap, SwapDetail } from "./routes/Swap";
import { Solvers } from "./routes/Solvers";
import { Plans } from "./routes/Plans";
import { Budget } from "./routes/Budget";
import { Proof } from "./routes/Proof";
import { NotFound } from "./routes/NotFound";

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <Landing /> },
      { path: "/app", element: <AppChat /> },
      { path: "/market", element: <Market /> },
      { path: "/market/:address", element: <ProviderDetail /> },
      { path: "/jobs", element: <Jobs /> },
      { path: "/jobs/:id", element: <JobDetail /> },
      { path: "/swap", element: <Swap /> },
      { path: "/swap/:id", element: <SwapDetail /> },
      { path: "/solvers", element: <Solvers /> },
      { path: "/plans", element: <Plans /> },
      { path: "/budget", element: <Budget /> },
      { path: "/proof", element: <Proof /> },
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
