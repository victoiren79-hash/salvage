import { Navigate, type RouteObject } from "react-router";
import { TabShell } from "./TabShell";
import { ImpactPage } from "../features/impact/ImpactPage";
import { ScanPage } from "../features/scan/ScanPage";
import { StockPage } from "../features/stock/StockPage";
import { NotFoundPage } from "./NotFoundPage";
import { RecommendationPage } from "../features/recommend/RecommendationPage";
import { MethodPage } from "../features/method/MethodPage";

export const routes: RouteObject[] = [
  {
    element: <TabShell />,
    children: [
      { path: "/", element: <Navigate to="/scan" replace /> },
      { path: "/scan", element: <ScanPage /> },
      { path: "/stock", element: <StockPage /> },
      { path: "/impact", element: <ImpactPage /> },
      { path: "/method", element: <MethodPage /> },
      { path: "/batch/:batchId", element: <RecommendationPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
