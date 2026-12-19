import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: {
          50: "#eef3fb",
          100: "#d8e3f5",
          200: "#b3c8ea",
          300: "#84a5da",
          400: "#557fc4",
          500: "#355fae",
          600: "#274b8f",
          700: "#1f3c73",
          800: "#1b325f",
          900: "#16294f",
          950: "#0e1c36",
        },
        brand: {
          DEFAULT: "#1f6feb",
          dark: "#1858c2",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Noto Sans Devanagari", "system-ui", "sans-serif"],
      },
      borderRadius: {
        xl: "1rem",
        "2xl": "1.25rem",
      },
    },
  },
  plugins: [],
};
export default config;
