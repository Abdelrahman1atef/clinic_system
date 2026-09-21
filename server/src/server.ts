import { env } from './config/env';
import app from './app';
import prisma from './config/db';
import redisClient from './config/redis';
import { provisionAllOrganizations } from './modules/permission/permission.service';

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION! Shutting down...');
  console.error(err.name, err.message);
  process.exit(1);
});

process.on('unhandledRejection', (err: unknown) => {
  console.error('UNHANDLED REJECTION!');
  console.error(err);
});

const startServer = async () => {
  try {
    await prisma.$connect();
    console.log('Database connected');

    // Spec §6 rule 1 / §20: the permission catalogue and the six system roles exist for every organisation.
    await provisionAllOrganizations();
    console.log('Permission catalogue and system roles provisioned');

    await redisClient.ping();
    console.log('Redis ping successful');

    app.listen(env.PORT, () => {
      console.log(`Server is running on port ${env.PORT} (${env.NODE_ENV})`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
