/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        yt: {
          bg: '#ffffff',
          bgDark: '#0f0f0f',
          surface: '#f8f8f8',
          surfaceDark: '#1b1b1b',
          raised: '#ffffff',
          raisedDark: '#212121',
          pill: '#f2f2f2',
          pillDark: '#272727',
          hover: '#e5e5e5',
          hoverDark: '#3f3f3f',
          red: '#ff0000',
          redHover: '#cc0000',
          cta: '#065fd4',
          ctaDark: '#3ea6ff',
          text: '#0f0f0f',
          textDark: '#f1f1f1',
          muted: '#606060',
          mutedDark: '#aaaaaa',
          border: 'rgba(0, 0, 0, 0.1)',
          borderDark: 'rgba(255, 255, 255, 0.1)',
        },
      },
      fontFamily: {
        sans: ['"Roboto"', '"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
