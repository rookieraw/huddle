import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import path from 'node:path';
import { IdentityModule } from '@huddle/identity';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ChatContactRequestModule } from './composition/chat/chat-contact-request.module';
import { ApiFallbackExceptionFilter } from './interface/http/api-fallback-exception.filter';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: path.resolve(process.cwd(), '../../.env'),
    }),
    IdentityModule,
    ChatContactRequestModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_FILTER, useClass: ApiFallbackExceptionFilter },
  ],
})
export class AppModule {}
