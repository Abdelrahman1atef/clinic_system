import app from './app';
import prisma from './config/db';
import redisClient from './config/redis';

const PORT = process.env.PORT || 5000;

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION! 💥 Shutting down gracefully...');
  console.error(err.name, err.message);
  // Ideally log to a file or monitoring service here
});

process.on('unhandledRejection', (err: any) => {
  console.error('UNHANDLED REJECTION! 💥');
  console.error(err.name, err.message);
});

const startServer = async () => {
  try {
    // Test DB connection
    await prisma.$connect();
    console.log('Database connected');

    // Test Redis connection
    await redisClient.ping();
    console.log('Redis ping successful');

    app.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
