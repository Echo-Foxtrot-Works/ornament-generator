// The Atomm platform SDK, loaded by script tag in the Atomm build (see lib/atomm/sdk.ts).

interface AtommExportIntent {
  intent: "download" | "openInStudio";
}

interface AtommExportFile {
  filename: string;
  blob: Blob;
}

interface AtommSdk {
  lifecycle: {
    on(event: "export", callback: (value: AtommExportIntent) => Promise<AtommExportFile | AtommExportFile[]>): void;
  };
  ui: {
    toast(options: { type?: "success" | "warning" | "error" | "info"; message: string; duration?: number }): Promise<string>;
    closeToast(id: string): Promise<void>;
  };
  // Present inside the platform; SDK 1.2.0 loaded on its own page has neither.
  user?: {
    isLoggedIn(): Promise<boolean>;
    login(): Promise<boolean>;
  };
  app?: {
    getLocale(): Promise<string>;
    getSupportedLocales(): Promise<Array<{ code: string; name: string }>>;
  };
}

interface Window {
  atomm?: AtommSdk;
}
