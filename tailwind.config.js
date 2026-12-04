const color = require('@k-vyn/coloralgorithm')

// biome-ignore format: we don't want to format the keys
const keys = ['50','100','200','300','400','500','600','700','800','900','950']

const props = {
  'properties': {
    'steps': 9,
    'hue': {
      'start': 190,
      'end': 200,
      'curve': 'easeInQuad',
    },
    'saturation': {
      'start': 0.1,
      'end': 1,
      'rate': 1,
      'curve': 'easeOutQuad',
    },
    'brightness': {
      'start': 0.99,
      'end': 0.7,
      'curve': 'linear',
    },
  },
  'options': {
    'minorSteps': [0, 1],
    'name': 'Blue',
    'provideInverted': false,
    'rotation': 'clockwise',
  },
}

const colors = color.generate(props.properties, props.options)
const blue = Object.fromEntries(
  colors[0].colors.map(({ hex }, i) => {
    return [keys[i], hex]
  }),
)

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{js,ts,jsx,tsx}', './index.html', './.storybook/**/*'],
  darkMode: 'selector',
  theme: {
    fontFamily: {
      sans: ['DM Sans Variable', 'system-ui', 'sans-serif'],
      heading: ['var(--font-heading)'],
      mono: ['var(--font-mono)'],
    },

    extend: {
      backgroundImage: {
        'contributor-card':
          'linear-gradient(108.4deg, #ecedee, #f1f2f3, #f5f6f7, #f6f7f8, #f5f6f7, #f1f2f3, #ecedee)',
      },
      colors: {
        blue,
        'home-surface': `color-mix(in srgb, color-mix(in srgb, ${blue[50]} 30%, white) calc(<alpha-value> * 100%), transparent)`,
        night: {
          page: '#0B1116',
          panel: '#111A22',
          inset: '#16212A',
          border: '#2A3A47',
          primary: '#EAF0F4',
          secondary: '#A2B1BD',
          muted: '#8B9DAB',
        },
      },
    },
  },
  plugins: [],
}
