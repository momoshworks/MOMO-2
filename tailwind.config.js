/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: {
          light: '#FFFFFF',
          dark: '#121214',
        },
        sidebar: {
          light: '#F9F9F9',
          dark: '#18181A',
        },
        inputBox: {
          light: '#F4F4F4',
          dark: '#222225',
        },
        subtle: {
          light: '#ECECEC',
          dark: '#26262A',
        }
      },
      fontFamily: {
        sans: ['Inter', 'Cairo', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      }
    },
  },
  plugins: [],
}
