import mongoose, { Document, Schema } from 'mongoose';

// Un alimento del catalogo: su nombre y las calorias que tiene cada 100 g.
export interface IFood {
    name: string;

    // Calorias (kcal) de 100 g del alimento
    caloriesPer100g: number;
}

export interface IFoodModel extends IFood, Document {}

const FoodSchema: Schema = new Schema(
    {
        // El nombre no se repite: asi al buscar no salen dos iguales
        name: { type: String, required: true, trim: true, unique: true },

        // Entre 0 y 1000: el aceite, que es lo que mas tiene, ronda las 900
        caloriesPer100g: { type: Number, required: true, min: 0, max: 1000 }
    },
    { timestamps: true, versionKey: false }
);

export default mongoose.model<IFoodModel>('Food', FoodSchema);
