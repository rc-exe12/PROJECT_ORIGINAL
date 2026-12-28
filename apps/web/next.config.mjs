/** @type {import('next').NextConfig} */
const nextConfig = {
  // The API serves the built files. The app is a static export: plain HTML, CSS and JavaScript, with no server of its own.
  output: 'export',
  reactStrictMode: true,
};

export default nextConfig;
