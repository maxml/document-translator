import { Module } from '@nestjs/common';
import { IntakeModule } from '../jobs/intake.providers';
import { UploadsController } from './uploads.controller';

@Module({
  imports: [IntakeModule],
  controllers: [UploadsController],
})
export class UploadsModule {}
