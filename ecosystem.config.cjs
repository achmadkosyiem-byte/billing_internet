module.exports = {
  apps: [
    {
      name: 'iqomedia-ops',
      script: './node_modules/tsx/dist/cli.mjs',
      args: 'server.ts',
      interpreter: 'node',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      kill_timeout: 5000,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: process.env.PORT || 3300,
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: process.env.PORT || 3300,
      },
    },
  ],
};
