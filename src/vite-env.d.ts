/// <reference types="vite/client" />

declare module '*.gz?base64' {
  const base64: string;
  export default base64;
}

declare const __PLANKAN_DISABLE_AI__: boolean;
