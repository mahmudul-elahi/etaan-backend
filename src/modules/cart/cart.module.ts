import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StoreAuthModule } from '../store-auth/store-auth.module.js';
import { CartController } from './cart.controller.js';
import { CartService } from './cart.service.js';

/** The bag: /store/cart. */
@Module({
  imports: [CatalogModule, StoreAuthModule],
  controllers: [CartController],
  providers: [CartService],
  exports: [CartService],
})
export class CartModule {}
