import express from 'express';
import { ExpressAdapter } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { INestApplication } from '@nestjs/common';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/nest-app.config';

let app: INestApplication | undefined;

async function getApp(): Promise<INestApplication> {
  if (app) return app;

  const expressApp = express();
  app = await NestFactory.create(AppModule, new ExpressAdapter(expressApp));
  configureNestApp(app);
  await app.init();
  return app;
}

export default async function handler(
  request: express.Request,
  response: express.Response,
) {
  const nestApp = await getApp();
  const expressInstance = nestApp.getHttpAdapter().getInstance();
  return expressInstance(request, response);
}
