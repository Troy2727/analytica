import type { Config } from "tailwindcss";
import type { PluginAPI } from "tailwindcss/types/config";
import flattenColorPalette from "tailwindcss/lib/util/flattenColorPalette";
import tailwindcssAnimate from "tailwindcss-animate";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
      },
      colors: {
        "discord-background": "#36393f",
        "discord-brand-color": "#5865f2",
        "discord-gray": "#36393f",
        "discord-text": "#dcddde",
        "discord-timestamp": "#72767d",
        // Sampled from the PayFlow reference card: surfaces, dividers and strong borders.
        navy: {
          700: "#243364",
          800: "#1c2657",
          900: "#0b1636",
          950: "#050a24",
        },
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        chart: {
          "1": "hsl(var(--chart-1))",
          "2": "hsl(var(--chart-2))",
          "3": "hsl(var(--chart-3))",
          "4": "hsl(var(--chart-4))",
          "5": "hsl(var(--chart-5))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "aurora-1": "aurora-1 22s ease-in-out infinite",
        "aurora-2": "aurora-2 26s ease-in-out infinite",
        "aurora-3": "aurora-3 30s ease-in-out infinite",
        wave: "wave 18s linear infinite",
        "wave-slow": "wave 30s linear infinite reverse",
        "blur-fade": "blur-fade 0.4s ease-out both",
        // Live now panel
        "live-pulse": "live-pulse 2s ease-in-out infinite",
        "live-pulse-fast": "live-pulse-fast 1s ease-in-out infinite",
        "row-in": "row-in 0.16s cubic-bezier(0.16, 1, 0.3, 1) both",
        "new-tag-settle": "new-tag-settle 2s ease-out forwards",
        "dot-ring": "dot-ring 1.2s ease-out forwards",
        // Hero scene
        float: "float 5s ease-in-out infinite",
        "bar-rise": "bar-rise 1.5s cubic-bezier(0.16, 1, 0.3, 1) both",
        // Rise once, then keep pulsing; per-bar delays and durations are set inline as two-value lists
        "bar-live": "bar-rise 1.5s cubic-bezier(0.16, 1, 0.3, 1) both, bar-pulse 2s ease-in-out infinite alternate",
        "bar-pulse": "bar-pulse 1.6s ease-in-out infinite alternate",
        "line-draw": "line-draw 2.5s ease-out both",
        shimmer: "shimmer 4s ease-in-out infinite",
        "stream-in": "stream-in 0.5s cubic-bezier(0.16, 1, 0.3, 1) both",
      },
      keyframes: {
        float: {
          "0%, 100%": { transform: "translateY(-8px)" },
          "50%": { transform: "translateY(8px)" },
        },
        "bar-rise": {
          from: { transform: "scaleY(0)" },
          to: { transform: "scaleY(1)" },
        },
        "bar-pulse": {
          from: { transform: "scaleY(1)" },
          to: { transform: "scaleY(0.55)" },
        },
        "line-draw": {
          from: { strokeDashoffset: "1" },
          to: { strokeDashoffset: "0" },
        },
        "stream-in": {
          from: { opacity: "0", transform: "translateY(-12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        shimmer: {
          "0%, 20%": { backgroundPosition: "100% 0" },
          "80%, 100%": { backgroundPosition: "0% 0" },
        },
        "aurora-1": {
          "0%, 100%": { transform: "translate(0, 0) scale(1)" },
          "50%": { transform: "translate(8%, 6%) scale(1.1)" },
        },
        "aurora-2": {
          "0%, 100%": { transform: "translate(0, 0) scale(1)" },
          "50%": { transform: "translate(-10%, -4%) scale(1.15)" },
        },
        "aurora-3": {
          "0%, 100%": { transform: "translate(0, 0) scale(1.05)" },
          "50%": { transform: "translate(6%, -8%) scale(0.95)" },
        },
        wave: {
          from: { transform: "translateX(0)" },
          to: { transform: "translateX(-50%)" },
        },
        "blur-fade": {
          from: {
            opacity: "0",
            filter: "blur(var(--blur-fade-blur))",
            transform: "translateY(var(--blur-fade-y))",
          },
          to: {
            opacity: "1",
            filter: "blur(0px)",
            transform: "translateY(calc(var(--blur-fade-y) * -1))",
          },
        },
        "live-pulse": {
          "0%, 100%": { transform: "scale(1)", opacity: "1" },
          "50%": { transform: "scale(1.3)", opacity: "0.7" },
        },
        "live-pulse-fast": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.7" },
        },
        "row-in": {
          from: { opacity: "0", transform: "translateY(-8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "new-tag-settle": {
          "0%, 70%": { opacity: "1" },
          "100%": { opacity: "0.6" },
        },
        "dot-ring": {
          from: { transform: "translate(-50%, -50%) scale(0.6)", opacity: "0.8" },
          to: { transform: "translate(-50%, -50%) scale(2.4)", opacity: "0" },
        },
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
    },
  },
  plugins: [
    tailwindcssAnimate,
    function({ addBase, theme }: PluginAPI) {
      const allColors = flattenColorPalette(theme("colors"));
      const newVars = Object.fromEntries(
        Object.entries(allColors).map(([key, val]) => [`--${key}`, val])
      );
     
      addBase({
        ":root": newVars,
      });
    }
  ],
};

export default config;
