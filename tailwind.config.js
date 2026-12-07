/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./Web.html', './dispo.html', './admin.html'],
  theme: {
    extend: {
      colors: {
        // Palet lama (dipertahankan agar tidak merusak halaman lain)
        ivory: '#FAF7F2',
        charcoal: '#3A2D2A',
        roseDeep: '#6E3B46',
        gold: '#C8A96E',
        goldDark: '#A68646',
        // Palet minimalis Web.html
        paper: '#FBF6EC',   // ivory hangat
        ink: '#242220',     // arang hangat
        stone: '#665E53',   // teks sekunder (kontras dicatat di FEAT-004)
        line: '#E6DCC8',    // garis hairline
        sand: '#D9C49A',    // champagne, untuk teks di atas foto gelap & latar tipis
        accent: '#74562A',  // emas champagne tua (kontras dicatat di FEAT-004)
        champagne: '#E8D7B0', // champagne terang (dekoratif, bukan teks)
        beige: '#EFE5D3'      // beige lembut untuk latar
      },
      fontFamily: {
        serif: ['"Cormorant Garamond"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        script: ['"Great Vibes"', 'cursive']
      },
      animation: {
        'spin-slow': 'spin 6s linear infinite'
      }
    }
  },
  plugins: []
};
