module.exports = {
  content: ["./index.html", "./app.mjs"],
  theme: {
    fontFamily: {
      sans: ['"Noto Sans JP"', "ui-sans-serif", "system-ui", "sans-serif"]
    },
    extend: {
      colors: {
        paper: "#f7f7f1",
        ink: "#22261f",
        muted: "#656d60",
        line: "#dde1d7",
        panel: "#fffefa",
        action: "#0f6f5d",
        actionSoft: "#e6f2ee",
        warn: "#a14c14",
        warnSoft: "#fff0dc",
        done: "#58635a",
        doneSoft: "#edf0eb"
      },
      boxShadow: {
        panel: "0 18px 46px rgba(35, 44, 31, 0.10)"
      }
    }
  }
};
