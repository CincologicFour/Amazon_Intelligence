// import 'reflect-metadata';
// import { NestFactory } from '@nestjs/core';
// import { ConfigService } from '@nestjs/config';
// import { AppModule } from './app.module';
// import { AllExceptionsFilter } from './common/all-exceptions.filter';

// async function bootstrap() {
//   const app = await NestFactory.create(AppModule);
//   const config = app.get(ConfigService);

//   app.enableCors({ origin: config.get<string>('FRONTEND_ORIGIN') });
//   app.useGlobalFilters(new AllExceptionsFilter());

//   const port = config.get<number>('PORT') ?? 4000;
//   await app.listen(port);
//   // eslint-disable-next-line no-console
//   console.log(`API listening on :${port}`);
// }

// bootstrap();

import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

 const frontendOrigin = 'https://amazon-intelligence-uk.onrender.com';

app.enableCors({
  origin: frontendOrigin,
  credentials: true,
});

  app.useGlobalFilters(new AllExceptionsFilter());

  const port = config.get<number>('PORT') ?? 4000;

  await app.listen(port, '0.0.0.0');

  // eslint-disable-next-line no-console
  console.log(`API listening on :${port}`);

  // eslint-disable-next-line no-console
  console.log(`CORS allowed origin: ${frontendOrigin}`);
}

bootstrap();