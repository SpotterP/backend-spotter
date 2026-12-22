import mongoose, { Document, Schema } from 'mongoose';

export interface IGroupMessage {

    group: mongoose.Types.ObjectId;

    author: mongoose.Types.ObjectId;

    text: string;

}

export interface IGroupMessageModel extends IGroupMessage, Document {}

const GroupMessageSchema: Schema = new Schema(

    {

        group: { type: Schema.Types.ObjectId, ref: 'Group', required: true },

        author: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        text: { type: String, required: true, trim: true }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// los mensajes se piden por grupo yordenados por fecha
GroupMessageSchema.index({ group: 1, createdAt: -1 });

export default mongoose.model<IGroupMessageModel>('GroupMessage', GroupMessageSchema);
