module.exports = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#14251f",
        forest: "#145b43",
        mint: "#e5f3ed",
        canvas: "#f6f8f6",
      },
      boxShadow: {
        card: "0 16px 42px rgba(20, 37, 31, 0.08)",
      },
    },
  },
  plugins: [require("@tailwindcss/forms")],
};
