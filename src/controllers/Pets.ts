import { NextFunction, Request, Response } from 'express';
import PetService from '../services/PetService';

// Controladores del catalogo de mascotas y de la mascota del usuario.
// La mascota es siempre la del usuario del token (req.user.id), nunca un dato que llegue en la peticion.

// Sirve el catalogo estatico: todas las especies con su id, su nombre y su estilo
const listPetSpecies = async (_req: Request, res: Response, next: NextFunction) => {
    try {
        res.status(200).json({ pets: PetService.listPetSpecies() });
    } catch (error) {
        next(error);
    }
};

// Devuelve la mascota actual del usuario: la especie que ha elegido, o null si aun no ha elegido ninguna
const getMyPet = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const pet = await PetService.getMyPet(req.user!.id);

        res.status(200).json({ pet });
    } catch (error) {
        next(error);
    }
};

// Guarda la especie elegida por el usuario (PUT /users/me/pet).
// La especie ya ha pasado por Joi, que rechaza las que no existen con un 422
const chooseMyPet = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const pet = await PetService.chooseMyPet(req.user!.id, req.body.species);

        if (pet) {
            res.status(200).json({ pet });
        } else {
            // No deberia llegar: Joi ya filtro las especies que no existen
            res.status(422).json({ message: 'Esa especie no existe en el catalogo de mascotas' });
        }
    } catch (error) {
        next(error);
    }
};

export default { listPetSpecies, getMyPet, chooseMyPet };