import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Albion — House Tracker",
    short_name: "Albion",
    description: "Dishes, bins, fridge, and house tasks for 38 Albion.",
    start_url: "/",
    display: "standalone",
    background_color: "#f8f8f2",
    theme_color: "#f8f8f2",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
