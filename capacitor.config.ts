import type { CapacitorConfig } from "@capacitor/cli";

// App nativo Studio Essência (Android + iOS) a partir do mesmo site.
// appId é o identificador único nas lojas: depois de publicado, não muda.
// Troque antes de publicar se vender para outro salão (ex.: com.nikolasneves.outrosalao).
const config: CapacitorConfig = {
  appId: "com.nikolasneves.studioessencia",
  appName: "Studio Essência",
  webDir: "dist",
  backgroundColor: "#fbf6ef",
  android: {
    backgroundColor: "#fbf6ef",
  },
  ios: {
    backgroundColor: "#fbf6ef",
    contentInset: "automatic",
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
